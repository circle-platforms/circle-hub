import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTOIDS } from '../testing/channels.ts';
import type { Dispatch } from './delivery.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { executedFileName, executedWorkbooks, partProblems, readScopeInput, readScopeReceipt, refusePart, type ExecutedPart, type ScopeRef } from './scope-delivery.ts';
import { CallFailure } from './text.ts';

const [A, B, C, D, E] = AUTOIDS;
const X = '990000000000000049';
const SHOW = 'show pool', STORE = 'demo store file backup', BOOT_ON = 'demo mirror boot on', RELOAD = 'demo reload file backup';
const RUN = (k: number): string => `run_${String(k).padStart(26, '0')}`;
const HEX = (digit: string): string => digit.repeat(64);
const refused = (path: string) => (error: unknown): boolean => error instanceof CallFailure && error.category === 'invalid_parameters' && error.path === path;

/** A settled test execution as the Hub reports it: every case passed. */
const dispatchOf = (k: number, items: string[], over: Partial<Dispatch> = {}): Dispatch => ({ run: RUN(k), job: HEX(String(k)), plan_run: RUN(k + 10), sha256: HEX('abcdef'[k - 1]), items, rows: items.map((item) => ({ item, verdict: 'pass' })), ...over });
const partOf = (scope: number, dispatch: Dispatch, file = 'case.xlsx', delivery = 'delivery-1', directory = ''): ExecutedPart => ({
  file, sha256: dispatch.sha256, job: dispatch.job, run: dispatch.run, plan_run: dispatch.plan_run, items: [...dispatch.items], scope, delivery, path: [directory, delivery, file].filter(Boolean).join('/'),
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
test('executed workbooks are named case-1.xlsx and so on, the last one case.xlsx, and each is the one its job ran', () => {
  assert.deepEqual([1, 2, 3].map((n) => Array.from({ length: n }, (_, at) => executedFileName(at, n))), [['case.xlsx'], ['case-1.xlsx', 'case.xlsx'], ['case-1.xlsx', 'case-2.xlsx', 'case.xlsx']]);
  const one = Buffer.from('first workbook'), two = Buffer.from('second workbook');
  const jobs = [{ ...dispatchOf(1, [A]), sha256: sha256(one) }, { ...dispatchOf(2, [B, C]), sha256: sha256(two) }];
  const made = executedWorkbooks([{ dispatch: jobs[0], bytes: one }, { dispatch: jobs[1], bytes: two }]);
  assert.ok(made.ok);
  if (!made.ok) return;
  assert.deepEqual(made.files, [{ name: 'case-1.xlsx', bytes: one }, { name: 'case.xlsx', bytes: two }]);
  assert.deepEqual(made.workbooks, [
    { file: 'case-1.xlsx', sha256: sha256(one), job: jobs[0].job, run: jobs[0].run, plan_run: jobs[0].plan_run, items: [A] },
    { file: 'case.xlsx', sha256: sha256(two), job: jobs[1].job, run: jobs[1].run, plan_run: jobs[1].plan_run, items: [B, C] },
  ]);
  assert.deepEqual(executedWorkbooks([{ dispatch: jobs[0], bytes: one }, { dispatch: jobs[1], bytes: Buffer.from('not what ran') }]), { ok: false, at: 1 });
  assert.deepEqual(executedWorkbooks([]), { ok: true, files: [], workbooks: [] });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
const REF: ScopeRef = { scope: 2, directory: 'compile-scopes/2', delivery: 'delivery-1' };
const RECEIPT_PATH = 'compile-scopes/2/delivery-1/delivery.json';
function receiptOf(parts: Dispatch[], over: Record<string, unknown> = {}): Record<string, unknown> {
  const items = parts.flatMap((part) => part.items);
  return {
    schema: 'case-delivery@1', incomplete: false, hints: [],
    totals: { cases: items.length + 1, accepted: items.length, failed: 1, unsettled: 0, unrun: 0 },
    cases: [...items.map((autoid) => ({ autoid, status: 'accepted', verdict: 'pass' })), { autoid: X, status: 'failed', verdict: 'fail' }],
    dispatches: parts.map((part) => ({ run: part.run, job: part.job, plan_run: part.plan_run, sha256: part.sha256, items: part.items })),
    pass_volume: parts.length === 0 ? null : parts.length === 1
      ? { file: 'case.xlsx', sha256: parts[0].sha256, run: parts[0].run, job: parts[0].job, plan_run: parts[0].plan_run, items: parts[0].items }
      : { workbooks: parts.map((part, at) => ({ file: executedFileName(at, parts.length), sha256: part.sha256, job: part.job, run: part.run, plan_run: part.plan_run, items: part.items })), runs: parts.map((part) => part.run), items },
    unsuccessful_volume: { items: [{ autoid: X, plan_run: RUN(30), run: RUN(31) }, { autoid: B, plan_run: RUN(32), run: null }], dispatched: false },
    progress: { original: items.length + 1, compiled: items.length + 1, executed: items.length + 1, runner_passed: items.length, confirmed: items.length, delivered: items.length },
    pass_audit: { markers: 2, read: 4, downgraded: [{ run: RUN(1), item: A, where: 'w', line: 'l' }], wordless: 1 },
    added_runs: [RUN(40)], unsent_runs: [],
    ...over,
  };
}

test('a scope receipt is read into its executed workbooks, in the form of one workbook and of several', () => {
  const [d1, d2] = [dispatchOf(1, [A, B]), dispatchOf(2, [C])];
  const single = readScopeReceipt(receiptOf([d1]), REF);
  assert.deepEqual(single.parts, [partOf(2, d1, 'case.xlsx', 'delivery-1', 'compile-scopes/2')]);
  assert.equal(single.parts[0].path, 'compile-scopes/2/delivery-1/case.xlsx');
  const several = readScopeReceipt(receiptOf([d1, d2]), { scope: 1, directory: '', delivery: 'delivery-3' });
  assert.deepEqual(several.parts.map((part) => [part.file, part.path, part.items]), [['case-1.xlsx', 'delivery-3/case-1.xlsx', [A, B]], ['case.xlsx', 'delivery-3/case.xlsx', [C]]]);
  assert.deepEqual(readScopeReceipt(receiptOf([]), REF).parts, []);
  assert.deepEqual(single.unsuccessful?.items, [{ autoid: X, plan_run: RUN(30), run: RUN(31) }, { autoid: B, plan_run: RUN(32), run: null }]);
  assert.deepEqual(single.passMoved, []);
  const moved = [{ autoid: A, channels: [] }];
  assert.deepEqual(readScopeReceipt(receiptOf([d1], { pass_volume: { ...(receiptOf([d1]).pass_volume as object), moved_tail: moved } }), REF).passMoved, moved);
  assert.equal(single.dispatches.length, 1);
  assert.deepEqual(single.progress, { original: 3, compiled: 3, executed: 3, runner_passed: 2, confirmed: 2, delivered: 2 });
  assert.equal(single.passAudit.markers, 2);
  assert.deepEqual(single.addedRuns, [RUN(40)]);
});

test('a receipt that is not the final delivery of its scope is refused with the position of the file', () => {
  const d = dispatchOf(1, [A]);
  const ok = receiptOf([d]);
  for (const bad of [
    { ...ok, schema: 'case-delivery@2' },
    { ...ok, incomplete: true },
    { ...ok, totals: { cases: 1 } },
    { ...ok, cases: [{ autoid: A, status: 'done' }] },
    { ...ok, dispatches: [{ run: RUN(1) }] },
    { ...ok, pass_volume: { ...(ok.pass_volume as object), file: '../case.xlsx' } },
    { ...ok, pass_volume: { ...(ok.pass_volume as object), file: 'delivery_report.md' } },
    { ...ok, pass_volume: null },
    { ...ok, pass_volume: { ...(ok.pass_volume as object), items: [A, B] } },
    { ...ok, unsuccessful_volume: { items: [{ autoid: B }] } },
  ]) assert.throws(() => readScopeReceipt(bad, REF), refused(RECEIPT_PATH), JSON.stringify(bad).slice(0, 120));
  assert.throws(() => readScopeReceipt('text', REF), refused(RECEIPT_PATH));
  assert.throws(() => readScopeInput({ name: 'x' }, REF), refused('compile-scopes/2/delivery-1/delivery-input.json'));
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
test('a part is judged by the Hub: the digest of the delivered file, the cases the job ran, and that every one passed', () => {
  const job = dispatchOf(1, [A, B]);
  const part = partOf(1, job);
  assert.deepEqual(partProblems(part, job, job.sha256), []);
  assert.deepEqual(partProblems(part, job, HEX('f')), [{ kind: 'sha256' }]);
  assert.deepEqual(partProblems({ ...part, items: [A, C] }, job, job.sha256), [{ kind: 'items', extra: [C], missing: [B] }]);
  const failing = { ...job, rows: [{ item: A, verdict: 'pass' }, { item: B, verdict: 'fail' }] };
  assert.deepEqual(partProblems(part, failing, job.sha256), [{ kind: 'not_passed', items: [B] }]);
  const notRun = { by: { item: A, step: 1 }, reason: 'r', next_action: 'n' };
  const skipped = { ...job, rows: [{ item: A, verdict: 'pass' }, { item: B, verdict: 'none', not_executed: notRun }] };
  assert.deepEqual(partProblems(part, skipped, job.sha256), [{ kind: 'not_passed', items: [B] }]);
  assert.deepEqual(partProblems(part, { ...job, rows: [{ item: A, verdict: 'pass' }, { item: B, verdict: 'pass', not_executed: notRun }] }, job.sha256), [{ kind: 'not_passed', items: [B] }], 'a pass the executor did not run is no pass');
  assert.deepEqual(partProblems(part, { ...failing, sha256: HEX('e') }, job.sha256).map((problem) => problem.kind), ['sha256', 'not_passed']);
  assert.throws(() => refusePart(part, [{ kind: 'sha256' }]), refused(part.path));
});

