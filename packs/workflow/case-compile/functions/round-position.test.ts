import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MAX_ROUNDS, MAX_VOLUMES } from './delivery.ts';
import { ATTRIBUTION, labelOf } from './generated/vocabulary.ts';
import { main } from '../tools/pipeline.ts';
import { capturing } from '../testing/flow-bench.ts';
import { batchOutcome, indexBatchReturns, latestReturns, position, roundDirectories, roundDirectory } from './round-position.ts';
import { RETURNS_FORMAT } from './returns-format.ts';
import { CallFailure } from './text.ts';

const PLAN = 'run_01planplanplanplanplan00', NEXT = 'run_01planplanplanplanplan01', MERGE = 'run_01mergemergemergemerge01';
const autoid = (n: number) => '99000000000000' + String(1000 + n);

test('one attempt keeps the source index and output directory of each batch, including the last partial one', () => {
  const batches = [64, 64, 28].map((count, b) => {
    const rows = Array.from({ length: count }, (_, j) => {
      const n = b * 64 + j + 1;
      return { item: autoid(n), verdict: n === 75 ? 'fail' : 'pass', log: 'job/log.txt' };
    });
    return {
      dir: b === 0 ? 'returns-1' : `returns-1-b${b + 1}`,
      index: { schema: 'device-returns@1', format: RETURNS_FORMAT, jobs: [{ outcome: 'effective', plan_run: PLAN, ended: 'done', rows }, { outcome: 'not_dispatched', rows: [] }] },
    };
  });
  const found = indexBatchReturns(batches, PLAN);
  assert.equal(found.size, 156);
  assert.equal(found.get(autoid(64))!.dir, 'returns-1');
  assert.equal(found.get(autoid(65))!.dir, 'returns-1-b2');
  assert.equal(found.get(autoid(75))!.index, batches[1].index);
  assert.equal(found.get(autoid(75))!.row.verdict, 'fail');
  assert.equal(found.get(autoid(156))!.dir, 'returns-1-b3');
});

test('an ambiguous item, a different plan and an unsent batch cannot supply a missing return', () => {
  const batch = (dir: string, ids: number[], plan = PLAN, outcome = 'effective') => ({
    dir,
    index: { schema: 'device-returns@1', format: RETURNS_FORMAT, jobs: [{ plan_run: plan, ended: 'done', outcome, rows: ids.map(n => ({ item: autoid(n), verdict: 'pass' })) }] },
  });
  const primary = batch('returns-1', [1, 2]);
  const found = indexBatchReturns([primary, batch('returns-1-b2', [2, 3, 3]), batch('returns-1-b3', [4], NEXT), batch('returns-1-b4', [5], PLAN, 'not_dispatched')]);
  assert.deepEqual([...found.keys()], [autoid(1)]);
  assert.equal(indexBatchReturns([primary], NEXT).size, 0);
  assert.equal(indexBatchReturns([{ dir: 'returns-1', index: null }, batch('returns-1-b2', [2])]).size, 0);
});

test('a batch has reached the devices only with the returns of its own merge, plan and complete item set', () => {
  const scope = [autoid(65), autoid(66)];
  const rows = [{ item: scope[0], verdict: 'fail' }, { item: scope[1], verdict: 'inconc' }];
  const ran = { plan_run: PLAN, outcome: 'effective', ended: 'done', rows };
  const missing = { fact: '合成', next_action: '核对' };
  const unsent = { plan_run: PLAN, outcome: 'not_dispatched', ended: 'done', rows: [], member_missing_facts: [missing] };
  const outcome = (jobs: unknown[], run = MERGE) => batchOutcome('returns-1-b2', { schema: 'device-returns@1', format: RETURNS_FORMAT, run, jobs }, PLAN, MERGE, scope);
  assert.deepEqual(outcome([unsent]), { effective: false, unsent: true, unsent_facts: [missing] });
  assert.deepEqual(outcome([ran, unsent]), { effective: true });
  assert.throws(() => outcome([ran], NEXT), CallFailure);
  assert.throws(() => outcome([{ ...ran, plan_run: NEXT }]), CallFailure);
  assert.throws(() => outcome([{ ...ran, ended: 'unknown' }]), CallFailure);
  assert.throws(() => outcome([{ ...ran, rows: [] }]), CallFailure);
  assert.throws(() => outcome([{ ...ran, rows: [rows[0]] }]), CallFailure);
  assert.throws(() => outcome([{ ...ran, rows: [rows[1], rows[1]] }]), CallFailure);
  assert.throws(() => outcome([{ ...ran, rows: [rows[1], { item: autoid(67), verdict: 'pass' }] }]), CallFailure);
});

const c = (n: number, extra: Record<string, unknown> = {}) => ({ k: '0' + n, autoid: autoid(n), title: '合成用例 0' + n, recompose: { index: '0' + n, item: 'n/r0' + n }, plan: { index: '0' + n, item: 'doc:0' + n }, stage: 'ready', attempts: { recompose: 1, write: 1 }, ...extra });
const world = (state: Record<string, unknown> | null, open: unknown = { recompose_run: 'run_01recomposerecompose00', plan_run: PLAN }) => {
  const dir = mkdtempSync(join(tmpdir(), 'position-'));
  process.chdir(dir);
  if (open !== null) writeFileSync('open-compile.json', JSON.stringify(open));
  if (state !== null) writeFileSync('pipeline.json', JSON.stringify({ schema: 'compile-pipeline@1', width: 6, max_attempts: 5, model: 'synthetic-model', recompose_run: 'run_01recomposerecompose00', plan_run: PLAN, recompose_dir: 'recompose-run', plan_dir: 'plan-run', records_dir: 'records', open: 'open-compile.json', cases: [c(0)], ...state }));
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
  world({ cases: [c(0, { device_rounds: 1 }), c(1, { prior: [{ plans: 'rework-2/prior-plans', returns: 'returns-1', notes: 'notes' }] }), c(2, { stage: 'stopped', stopped: '合成：三次没写出', retried: PLAN }), c(3, { stage: 'excluded', excluded: '合成：不进卷' }), c(4, { stage: 'writing', review: undefined })] });
  const first = (await ask()).state!;
  assert.deepEqual([first.judge, first.plan_run, first.plan_dir, first.open, first.round_dir, first.limits, first.volume, first.counts, first.device_rounds], ['plumb', PLAN, 'plan-run', 'open-compile.json', '.', { device_rounds: MAX_ROUNDS, volumes: MAX_VOLUMES }, null, { cases: 5, in_play: 4, ready: 2, stopped: 1, excluded: 1, unfinished: 1 }, 1]);
  assert.deepEqual([first.stopped, first.excluded], [[{ k: '02', autoid: autoid(2), reason: '合成：三次没写出', retried: true }], [{ autoid: autoid(3), title: '合成用例 03', reason: '合成：不进卷' }]]);
  // The registered causes with their labels go with the position: the flow puts them into the schema of a failure analysis's hand-back.
  assert.deepEqual(first.attribution_codes.map((one) => one.code), [...ATTRIBUTION]);
  assert.equal(first.attribution_codes.find((one) => one.code === 'target_side')!.label, labelOf('attribution', 'target_side'));
  assert.deepEqual([first.plans, first.merge, first.returns, first.notes, first.delivery], [{ dir: 'plans-1' }, { dir: 'merge-1', run: null, refused: null }, { dir: 'returns-1', done: null, passed: 0, all_passed: false, rows: [] }, { dir: 'notes', have: [] }, { dir: 'delivery-1' }]);

  mkdirSync('plans-1'); mkdirSync('plans-2'); mkdirSync(join('merge-1'));
  mkdirSync('merge-2'); writeFileSync(join('merge-2', 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: PLAN, merge_run: MERGE, workbook: 'src:x', xlsx: 'x', items: 1 }));
  returns('returns-1', [{ item: autoid(0), verdict: 'pass', log: 'j/cases/a/log.txt' }, { item: autoid(1), verdict: 'fail', log: 'j/cases/b/log.txt', sessions: { dut0: 'j/cases/b/s.txt' } }]);
  mkdirSync('notes'); writeFileSync(join('notes', '01.json'), '{}'); writeFileSync(join('notes', 'readme.txt'), '');
  const second = (await ask()).state!;
  assert.deepEqual([second.plans, second.merge, second.merge_runs, second.notes], [{ dir: 'plans-3', latest: 'plans-2' }, { dir: 'merge-3', run: MERGE, refused: null }, [MERGE], { dir: 'notes', have: ['01'] }]);
  assert.deepEqual(second.returns, { dir: 'returns-2', done: 'returns-1', passed: 1, all_passed: false, rows: [{ k: '01', autoid: autoid(1), index: '01', verdict: 'fail', failed: true, unjudged: false, output: true, log: 'j/cases/b/log.txt', item_file: join('plan-run', 'items', '01.json'), prior: [{ plans: 'rework-2/prior-plans', returns: 'returns-1', notes: 'notes' }] }] });
  returns('returns-2', [{ item: autoid(0), verdict: 'pass' }, { item: autoid(1), verdict: 'pass' }]);
  assert.deepEqual([(await ask()).state!.returns.all_passed, (await ask()).state!.returns.done], [true, 'returns-2']);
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
  assert.deepEqual(resuming.merge, { dir: 'merge-3', run: null, refused: join('merge-2', 'refused.json'), in_progress: true }, 'an incomplete merge checkpoint resumes in the same merge directory');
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
