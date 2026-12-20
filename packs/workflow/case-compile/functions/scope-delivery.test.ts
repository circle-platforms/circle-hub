import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTOIDS, recipe } from '../testing/channels.ts';
import { volumeOrder, volumeProblems } from './channels.ts';
import type { Dispatch } from './delivery.ts';
import { generateWorkbookSet, type GenerationInput } from './generate.ts';
import { GENERATOR_MISMATCH } from './generate-workbook.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import {
  WHEN_NOT_MERGEABLE, choosePassVolume, executedFileName, executedWorkbooks, isManaged, partProblems, planMergedVolume, planUnsuccessfulVolume,
  readScopeInput, readScopeReceipt, reasonText, refusePart, refuseUnmergeable, regenerate, type ExecutedPart, type Regeneration, type ScopeRef,
  type VerifiedPart,
} from './scope-delivery.ts';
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
const verified = (scope: number, dispatch: Dispatch, directory = ''): VerifiedPart => ({ part: partOf(scope, dispatch, 'case.xlsx', 'delivery-1', directory), dispatch });

/** The recipes of one executed workbook: cases of one plan run. */
const regeneration = (plan: number, cases: Array<[string, string[]]>): Regeneration => ({ ok: true, recipes: cases.map(([autoid, lines]) => ({ ...recipe(autoid, lines), plan_run: RUN(plan) })) });
const recipesOf = (read: Regeneration): GenerationInput[] => (read.ok ? [...read.recipes] : []);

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

// ---------------------------------------------------------------------------------------------------------------------------------------------
test('whether an executed workbook can be generated again is decided from the recipes and the refusal, never from a message', () => {
  const recipes = [recipe(A, [SHOW])];
  const executed = sha256(generateWorkbookSet(recipes));
  assert.deepEqual(regenerate(() => recipes, executed), { ok: true, recipes });
  assert.deepEqual(regenerate(() => recipes), { ok: true, recipes }, 'no executed digest: the recipes alone');
  const changed = regenerate(() => recipes, HEX('0'));
  assert.ok(!changed.ok && changed.why === 'generator', 'the installed generator does not give the executed bytes');
  const old = regenerate(() => { throw new CallFailure('invalid_parameters', GENERATOR_MISMATCH, '先装上现在发布的版本'); }, executed);
  assert.ok(!old.ok && old.why === 'generator' && old.fact === GENERATOR_MISMATCH);
  const other = regenerate(() => { throw new CallFailure('invalid_parameters', '某个别的原因', '下一步'); });
  assert.ok(!other.ok && other.why === 'refused' && other.fact === '某个别的原因');
  assert.throws(() => regenerate(() => { throw new TypeError('a defect, not a refusal'); }), TypeError);
});

test('executed workbooks of several scopes are put together in the order of the selection, and the file is what the generator writes for them', () => {
  const first = regeneration(1, [[C, [SHOW]], [A, [SHOW]]]), second = regeneration(2, [[B, [STORE]], [E, [SHOW]]]);
  const selection = [A, B, C, D, E];
  const plan = planMergedVolume([first, second], selection);
  assert.ok(plan.merge);
  if (!plan.merge) return;
  const inOrder = [...recipesOf(first), ...recipesOf(second)].sort((a, b) => selection.indexOf(a.fields.autoid) - selection.indexOf(b.fields.autoid));
  assert.deepEqual(plan.items, [A, B, C, E]);
  assert.equal(plan.sha256, sha256(generateWorkbookSet(inOrder, { merged: true })));
  assert.equal(sha256(plan.bytes), plan.sha256);
  assert.deepEqual(plan.moved, volumeOrder(inOrder).moved);
  assert.deepEqual(plan.moved.map((row) => row.autoid), [B], 'a case that leaves state behind is placed last, and the record says so');
  assert.equal(plan.checks.conflicts, 0);
  assert.ok(plan.checks.rows_available > 0);
});

test('executed workbooks are not put together when a part cannot be generated again, and which part decides the reason', () => {
  const good = regeneration(1, [[A, [SHOW]]]);
  const old: Regeneration = { ok: false, why: 'generator', fact: GENERATOR_MISMATCH }, other: Regeneration = { ok: false, why: 'refused', fact: '另一个原因' };
  assert.deepEqual(planMergedVolume([good, old], [A, B]), { merge: false, reasons: [{ reason: 'generator' }] });
  assert.deepEqual(planMergedVolume([old, other], [A, B]), { merge: false, reasons: [{ reason: 'generator' }, { reason: 'refused', fact: '另一个原因' }] });
});

test('two commands the product documents as forbidden in one workbook, in different scopes, keep the workbooks apart and name both cases', () => {
  const first = regeneration(1, [[A, [BOOT_ON]]]), second = regeneration(2, [[B, [RELOAD]]]);
  assert.deepEqual(volumeProblems(recipesOf(first)), []);
  assert.deepEqual(volumeProblems(recipesOf(second)), []);
  const plan = planMergedVolume([first, second], [A, B]);
  assert.ok(!plan.merge);
  if (plan.merge) return;
  assert.equal(plan.reasons.length, 1);
  const [reason] = plan.reasons;
  assert.ok(reason.reason === 'conflict');
  if (reason.reason !== 'conflict') return;
  assert.deepEqual(reason.conflicts.map((row) => [row.side_a.map((one) => one.autoid), row.side_b.map((one) => one.autoid)]), [[[A], [B]]]);
  assert.deepEqual(reason.conflicts[0].side_a[0].commands, [BOOT_ON]);
});

test('workbooks of another execution identity, build or managed execution are never put together', () => {
  const first = regeneration(1, [[A, [SHOW]]]);
  const otherBuild: Regeneration = { ok: true, recipes: recipesOf(regeneration(2, [[B, [SHOW]]])).map((one) => ({ ...one, build: 'Other_Build' })) };
  assert.deepEqual(planMergedVolume([first, otherBuild], [A, B]), { merge: false, reasons: [{ reason: 'identity' }] });
  const managed: Regeneration = { ok: true, recipes: recipesOf(regeneration(2, [[B, [SHOW]]])).map((one) => ({ ...one, fields: { ...one.fields, execution_context: { segment: null, identity: 'unit-a' } } })) };
  assert.ok(isManaged(recipesOf(managed)[0]) && !isManaged(recipesOf(first)[0]));
  assert.deepEqual(planMergedVolume([first, managed], [A, B]), { merge: false, reasons: [{ reason: 'identity' }] });
  const alike: Regeneration = { ok: true, recipes: recipesOf(regeneration(3, [[C, [SHOW]]])).map((one) => ({ ...one, fields: { ...one.fields, execution_context: { segment: null, identity: 'unit-a' } } })) };
  assert.deepEqual(planMergedVolume([managed, alike], [B, C]), { merge: false, reasons: [{ reason: 'identity' }] }, 'a managed workbook is not put together even with cases of the same identity');
});

test('a refusal of the generator keeps the workbooks apart with its reason: the cases that do not fit the template together, a case twice', () => {
  const lines = Array.from({ length: 40 }, () => SHOW);
  const first = regeneration(1, [[A, lines]]), second = regeneration(2, [[B, lines]]);
  for (const part of [first, second]) assert.ok(generateWorkbookSet(recipesOf(part)).length > 0, 'each fits the template alone');
  for (const plan of [planMergedVolume([first, second], [A, B]), planMergedVolume([regeneration(1, [[A, [SHOW]]]), regeneration(2, [[A, [SHOW]]])], [A])]) {
    assert.ok(!plan.merge);
    if (plan.merge) return;
    assert.deepEqual(plan.reasons.map((reason) => reason.reason), ['refused']);
    assert.ok(plan.reasons[0].reason === 'refused' && plan.reasons[0].fact.length > 0, 'the refusal of the generator is kept for the report');
  }
  assert.throws(() => planMergedVolume([regeneration(1, [[A, [SHOW]]])], [B]), refused(`/cases/${A}`));
});

test('the pass volume is nothing, the one workbook as it ran, the merged file, or what the policy says when it cannot be made', () => {
  const [one, two] = [verified(1, dispatchOf(1, [A])), verified(2, dispatchOf(2, [B]), 'compile-scopes/2')];
  const must = (): never => assert.fail('the merge is not asked for');
  assert.deepEqual(choosePassVolume([], must), { kind: 'none' });
  assert.deepEqual(choosePassVolume([one], must), { kind: 'single', part: one });
  const merged = planMergedVolume([regeneration(1, [[A, [SHOW]]]), regeneration(2, [[B, [SHOW]]])], [A, B]);
  assert.ok(merged.merge);
  if (!merged.merge) return;
  assert.deepEqual(choosePassVolume([one, two], () => merged), { kind: 'merged', parts: [one, two], merged });
  const apart = { merge: false as const, reasons: [{ reason: 'identity' as const }] };
  assert.deepEqual(choosePassVolume([one, two], () => apart, 'deliver_executed_parts'), { kind: 'executed_parts', parts: [one, two], reasons: apart.reasons });
  assert.deepEqual(choosePassVolume([one, two], () => apart, 'stop'), { kind: 'stop', reasons: apart.reasons });
  assert.equal(choosePassVolume([one, two], () => apart).kind, WHEN_NOT_MERGEABLE === 'stop' ? 'stop' : 'executed_parts', 'the default is the one constant');
  assert.throws(() => refuseUnmergeable(apart.reasons), (error: unknown) => error instanceof CallFailure && error.category === 'invalid_parameters');
  assert.ok(reasonText({ reason: 'generator' }).length > 0 && reasonText({ reason: 'identity' }).length > 0 && reasonText({ reason: 'refused', fact: '' }).length > 0);
});

test('the unsuccessful volume is the last written case of each scope, in the order given, or no file and the reason', () => {
  const p1 = regeneration(1, [[B, [SHOW]], [X, [SHOW]]]), p2 = regeneration(2, [[D, [STORE]]]);
  const sources = [{ autoid: B, plan_run: RUN(1) }, { autoid: D, plan_run: RUN(2) }];
  const made = planUnsuccessfulVolume(sources, new Map([[RUN(1), p1], [RUN(2), p2]]));
  assert.ok(made.file);
  if (!made.file) return;
  const chosen = [recipesOf(p1)[0], recipesOf(p2)[0]];
  assert.equal(made.sha256, sha256(generateWorkbookSet(chosen, { merged: true })));
  assert.deepEqual(made.moved, volumeOrder(chosen).moved);
  const old: Regeneration = { ok: false, why: 'generator', fact: GENERATOR_MISMATCH };
  assert.deepEqual(planUnsuccessfulVolume(sources, new Map([[RUN(1), p1], [RUN(2), old]])), { file: false, why: 'generator', fact: GENERATOR_MISMATCH });
  const managed: Regeneration = { ok: true, recipes: recipesOf(p2).map((one) => ({ ...one, fields: { ...one.fields, execution_context: { segment: null, identity: 'unit-a' } } })) };
  assert.deepEqual(planUnsuccessfulVolume(sources, new Map([[RUN(1), p1], [RUN(2), managed]])), { file: false, why: 'managed', fact: '' });
  assert.throws(() => planUnsuccessfulVolume(sources, new Map([[RUN(1), p1]])), refused(`/cases/${D}`), 'a plan run that nobody generated again');
  assert.throws(() => planUnsuccessfulVolume([{ autoid: A, plan_run: RUN(1) }], new Map([[RUN(1), p1]])), refused(`/cases/${A}`), 'no recipe of the case in its plan run');
});

