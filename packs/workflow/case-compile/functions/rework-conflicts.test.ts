import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { conflictClaim, conflictForReview, conflictSources } from './rework-conflicts.ts';
import { RETURNS_FORMAT } from './returns-format.ts';

const planRun = 'run_01' + 'a'.repeat(24), batchPlanRun = 'run_01' + 'f'.repeat(24), mergeRun = 'run_01' + 'b'.repeat(24);
const root = 'c'.repeat(64), job = 'd'.repeat(64), workbook = 'e'.repeat(64);
const autoid = '990000000000000301', author = '配置合成间隔 61', manual = '间隔只可取 1 到 60', evidence = 'Interval out of range.';
const reference = `tree:${root}/manual/interval@${'1'.repeat(64)}`, statements = new Map([[reference, manual]]);
const fields = { autoid, title: '合成间隔', steps: [{ text: author, expected: ['显示已配置的间隔'] }] };
const plan = { run: planRun, root, items: [{ fields }] };
const note = { round: 2, judged: '模型判断作者要求与手册冲突', remedy: '待作者裁定', evidence, attribution: 'author_input', author_conflict: { author, manual, reference } };
const raw = { round: 2, cases: { [autoid]: note } };
const returned = { item: autoid, verdict: 'fail' };
const attempt = { job, plan_run: planRun, workbook_sha256: workbook, ended: 'done', outcome: 'effective', rows: [returned] };
const index = { schema: 'device-returns@1', format: RETURNS_FORMAT, run: mergeRun, jobs: [attempt] };
const failure = { autoid, index: '01', round: 2, returns: index };
const claim = conflictClaim(planRun, failure, raw)!;

test('only a claim recorded for this failure and this round can leave rework for adjudication', () => {
  assert.ok(claim);
  const attributed = (attribution: string | undefined) => conflictClaim(planRun, failure, { ...raw, cases: { [autoid]: { ...note, attribution } } });
  assert.ok(attributed('author_input'));
  // The owner's final-stage decisions keep the model's claim available for evidence checks despite
  // syntax rejection and internal references in its prose. Quotes and the job identity still decide.
  const held = { ...index, jobs: [{ ...attempt, rows: [{ ...returned, syntax_rejected: [{ command: 'widget interval' }] }] }] };
  const cited = { ...raw, cases: { [autoid]: { ...note, judged: '来自 ' + planRun, remedy: '核对 ' + reference } } };
  const from = conflictClaim(planRun, { ...failure, returns: held }, cited);
  assert.ok(from);
  assert.equal(conflictForReview(from, plan, statements, [evidence]), true);
  assert.equal(attributed('target_side'), null);
  for (const open of ['unattributed', undefined]) assert.equal(attributed(open), null, 'an analysis that has not settled the cause, or leaves it out as it is told to, leaves the case its rounds');
  assert.equal(attributed('producer_error'), null);
  assert.equal(conflictClaim(planRun, failure, { ...raw, cases: { [autoid]: { ...note, attribution: 'author_input', author_conflict: undefined } } }), null);
  const without = conflictClaim(planRun, failure, { ...raw, cases: { [autoid]: { ...note, evidence: undefined } } });
  assert.equal(without && conflictForReview(without, plan, statements, [evidence]), true, 'the claim rests on its two quotes, not on a passage of the device output');
  assert.equal(conflictClaim(planRun, { ...failure, round: 3 }, raw), null);
  assert.equal(conflictClaim(planRun, failure, { ...raw, round: 1 }), null);
  assert.equal(conflictClaim(planRun, failure, { ...raw, cases: { [autoid]: { ...note, round: 1 } } }), null);
  assert.equal(conflictClaim(mergeRun, failure, raw), null);
  for (const last of [
    { ...attempt, rows: [{ ...returned, item: 'other' }] },
    { ...attempt, rows: [{ ...returned, verdict: 'inconc' }] },
    { ...attempt, rows: [{ ...returned, verdict: 'pass' }] },
    { ...attempt, rows: [returned, returned] },
    { ...attempt, outcome: 'not_dispatched', rows: [] },
    { ...attempt, ended: 'unknown' },
  ]) assert.equal(conflictClaim(planRun, { ...failure, returns: { ...index, jobs: [attempt, last] } }, raw), null);
});

test('multi-batch failure claims match their own batch plan_run when distinct from the root compile plan_run', () => {
  const batchAttempt = { ...attempt, plan_run: batchPlanRun };
  const batchIndex = { ...index, jobs: [batchAttempt] };
  assert.equal(conflictClaim(planRun, { ...failure, returns: batchIndex }, raw), null);
  const batchClaim = conflictClaim(planRun, { ...failure, planRun: batchPlanRun, returns: batchIndex }, raw);
  assert.ok(batchClaim);
  assert.equal(batchClaim.planRun, batchPlanRun);
  const batchPlan = { ...plan, run: batchPlanRun };
  assert.equal(conflictForReview(batchClaim, batchPlan, statements, [evidence]), true);
  assert.equal(conflictForReview(batchClaim, plan, statements, [evidence]), false);
});

test('the verification run, plan, job, workbook and failed row must all own the device references', () => {
  const ref = (s: string) => 'src:' + sha256(Buffer.from(s));
  const log = ref(evidence), session = ref('seat# widget interval 61');
  const row = { ...returned, evidence: { log, sessions: { seat: session } } };
  const dispatch = { run: mergeRun, plan_run: planRun, job, sha256: workbook, items: [autoid], rows: [row] };
  assert.deepEqual(new Set(conflictSources(claim, dispatch)), new Set([log, session]));
  for (const changed of [
    { run: planRun }, { plan_run: mergeRun }, { job: root }, { sha256: root },
    { rows: [{ ...row, item: 'other' }] }, { rows: [{ ...row, verdict: 'pass' }] },
    { rows: [{ ...row, evidence: { log, sessions: { seat: 'bad reference' } } }] },
  ]) assert.deepEqual(conflictSources(claim, { ...dispatch, ...changed }), []);
});

test('author, manual and latest device quotes must match', () => {
  assert.equal(conflictForReview(claim, plan, statements, [evidence]), true);
  for (const changed of [
    { run: mergeRun }, { root: workbook }, { items: [] }, { items: [...plan.items, ...plan.items] },
    { items: [{ fields: { ...fields, autoid: 'other' } }] }, { items: [{ fields: { ...fields, steps: [] } }] },
  ]) assert.equal(conflictForReview(claim, { ...plan, ...changed }, statements, [evidence]), false);
  assert.equal(conflictForReview(claim, plan, new Map(), [evidence]), false);
  assert.equal(conflictForReview(claim, plan, new Map([[reference, '间隔可取任意整数']]), [evidence]), false);
  for (const texts of [[], ['no error'], ['Interval out', ' of range.']])
    assert.equal(conflictForReview(claim, plan, statements, texts), false);
});
