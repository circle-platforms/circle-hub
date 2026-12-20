import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTOIDS, recipe } from '../testing/channels.ts';
import { volumeOrder, volumeProblems } from './channels.ts';
import { deliveryReport, junitXmlReport, unsuccessfulReport, type CaseOutcome, type Dispatch, type ReportInput, type Status } from './delivery.ts';
import { generateWorkbookSet, type GenerationInput } from './generate.ts';
import { GENERATOR_MISMATCH } from './generate-workbook.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import {
  MERGED_FIELDS, WHEN_NOT_MERGEABLE, choosePassVolume, compositionLines, executedFileName, executedWorkbooks, finalCases, finalDispatches, isManaged,
  mergeReportInputs, mergedPassAudit, partProblems, passVolumeRecord, planMergedVolume, planUnsuccessfulVolume, readScopeInput, readScopeReceipt,
  reasonText, refusePart, refuseUnmergeable, regenerate, sumProgress, unsuccessfulSkipLine, unsuccessfulVolumeRecord, unwrittenNote, compositionOf, type ExecutedPart,
  type PassVolumeChoice, type Regeneration, type ScopeRef, type SkippedVolume, type VerifiedPart,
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
const regeneration = (plan: number, cases: Array<[string, string[]]>): Regeneration => ({ ok: true, executed: true, recipes: cases.map(([autoid, lines]) => ({ ...recipe(autoid, lines), plan_run: RUN(plan) })) });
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

test('what passVolumeRecord writes for workbooks delivered as executed is what readScopeReceipt reads back', () => {
  const bytes = [Buffer.from('one'), Buffer.from('two')];
  const jobs = bytes.map((buffer, at) => ({ ...dispatchOf(at + 1, [AUTOIDS[at]]), sha256: sha256(buffer) }));
  const made = executedWorkbooks(jobs.map((dispatch, at) => ({ dispatch, bytes: bytes[at] })));
  assert.ok(made.ok);
  if (!made.ok) return;
  const record = passVolumeRecord({ kind: 'executed_parts', parts: jobs.map((job, at) => verified(at + 1, job)), reasons: [{ reason: 'identity' }] }, made);
  const read = readScopeReceipt(receiptOf(jobs, { pass_volume: record }), { scope: 1, directory: '', delivery: 'delivery-final' });
  assert.deepEqual(read.parts.map((part) => [part.file, part.sha256, part.run, part.job, part.plan_run, part.items]), made.workbooks.map((one) => [one.file, one.sha256, one.run, one.job, one.plan_run, one.items]));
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
  assert.deepEqual(regenerate(() => recipes, executed), { ok: true, recipes, executed: true });
  assert.deepEqual(regenerate(() => recipes), { ok: true, recipes, executed: false }, 'no executed digest: the recipes alone, and not said to be the executed ones');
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

test('a part that was never compared with the digest of its executed workbook is not put together: that is a defect of the caller, not a state of a delivery', () => {
  const recipes = [{ ...recipe(B, [SHOW]), plan_run: RUN(2) }];
  const compared = regenerate(() => recipes, sha256(generateWorkbookSet(recipes))), alone = regenerate(() => recipes);
  assert.ok(compared.ok && compared.executed && alone.ok && !alone.executed);
  assert.ok(planMergedVolume([regeneration(1, [[A, [SHOW]]]), compared], [A, B]).merge);
  assert.throws(() => planMergedVolume([regeneration(1, [[A, [SHOW]]]), alone], [A, B]), TypeError);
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

test('the reason of a conflict names the cases and the commands of both sides: that is what tells a reader which workbooks cannot be one', () => {
  const [conflict, ...others] = volumeProblems([recipe(A, [BOOT_ON]), recipe(B, [RELOAD])]);
  assert.ok(conflict && !others.length);
  assert.deepEqual([conflict.side_a.map((one) => one.autoid), conflict.side_b.map((one) => one.autoid)], [[A], [B]]);
  const text = reasonText({ reason: 'conflict', conflicts: [conflict] });
  for (const side of [...conflict.side_a, ...conflict.side_b]) {
    assert.ok(text.includes(side.autoid), side.autoid);
    for (const command of side.commands) assert.ok(text.includes(command), command);
  }
});

test('workbooks of another execution identity, build or managed execution are never put together', () => {
  const first = regeneration(1, [[A, [SHOW]]]);
  const otherBuild: Regeneration = { ok: true, executed: true, recipes: recipesOf(regeneration(2, [[B, [SHOW]]])).map((one) => ({ ...one, build: 'Other_Build' })) };
  assert.deepEqual(planMergedVolume([first, otherBuild], [A, B]), { merge: false, reasons: [{ reason: 'identity' }] });
  const managed: Regeneration = { ok: true, executed: true, recipes: recipesOf(regeneration(2, [[B, [SHOW]]])).map((one) => ({ ...one, fields: { ...one.fields, execution_context: { segment: null, identity: 'unit-a' } } })) };
  assert.ok(isManaged(recipesOf(managed)[0]) && !isManaged(recipesOf(first)[0]));
  assert.deepEqual(planMergedVolume([first, managed], [A, B]), { merge: false, reasons: [{ reason: 'identity' }] });
  const alike: Regeneration = { ok: true, executed: true, recipes: recipesOf(regeneration(3, [[C, [SHOW]]])).map((one) => ({ ...one, fields: { ...one.fields, execution_context: { segment: null, identity: 'unit-a' } } })) };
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

test('what the generator refused is said without the position that opens its sentence and without its advice, in the reason and in the line of the unsuccessful volume', () => {
  const fact = '/rows：这是它说的原因；这是给一份完整脑图的建议';
  const said = [reasonText({ reason: 'refused', fact }), unsuccessfulSkipLine({ count: 1, skipped: { file: false, why: 'refused', fact } }) ?? ''];
  for (const text of said) {
    assert.ok(text.includes('这是它说的原因'), 'the generator\'s own fact is kept');
    assert.ok(!text.includes('/rows') && !text.includes('这是给一份完整脑图的建议'), 'neither its position nor its advice is');
  }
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
  const managed: Regeneration = { ok: true, executed: false, recipes: recipesOf(p2).map((one) => ({ ...one, fields: { ...one.fields, execution_context: { segment: null, identity: 'unit-a' } } })) };
  assert.deepEqual(planUnsuccessfulVolume(sources, new Map([[RUN(1), p1], [RUN(2), managed]])), { file: false, why: 'managed', fact: '' });
  assert.throws(() => planUnsuccessfulVolume(sources, new Map([[RUN(1), p1]])), refused(`/cases/${D}`), 'a plan run that nobody generated again');
  assert.throws(() => planUnsuccessfulVolume([{ autoid: A, plan_run: RUN(1) }], new Map([[RUN(1), p1]])), refused(`/cases/${A}`), 'no recipe of the case in its plan run');
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
const history = (ordinal: number, verdict: string, k: number): CaseOutcome['history'][number] => ({ ordinal, run: RUN(k), job: HEX(String(k)), verdict });
const outcomeOf = (autoid: string, status: Status, rows: CaseOutcome['history'], extra: Partial<CaseOutcome> = {}): CaseOutcome => ({ autoid, status, history: rows, ...extra });
type Input = ReportInput & { claims?: Record<string, Array<{ case: string; bed: string }>>; composedHead?: string[] };
const PASS = dispatchOf(1, [A]), PASS_C = dispatchOf(3, [C]);
const rowsOf = (cases: CaseOutcome[]) => ({ cases: cases.length, accepted: cases.filter((c) => c.status === 'accepted').length, failed: cases.filter((c) => c.status === 'failed').length, unsettled: 0, unrun: 0 });
const titles = Object.fromEntries([A, B, C, D, E, X].map((id) => [id, `T-${id.slice(-2)}`]));
const outside = (...ids: string[]) => ids.map((autoid) => ({ autoid, title: titles[autoid] }));

/** The report input of one delivered scope, with every optional field there is. */
function scopeInput(number: number, cases: CaseOutcome[], pass: Dispatch | null, others: string[], over: Partial<Input> = {}): Input {
  const lost = cases.filter((c) => c.status !== 'accepted');
  return {
    name: `scope-${number}`, generatedAt: '2026-12-20 10:00', build: 'BUILD', judge: 'plumb',
    assembly: { cases, pass, unsuccessful: lost.length ? { items: lost.map((c) => c.autoid), sources: Object.fromEntries(lost.map((c) => [c.autoid, { plan_run: RUN(20 + number), run: RUN(number) }])) } : null, totals: rowsOf(cases) },
    notes: { cases: Object.fromEntries(lost.map((c) => [c.autoid, { judged: 'j', remedy: 'r', cause: 'c' }])) },
    originals: Object.fromEntries(cases.map((c) => [c.autoid, { title: titles[c.autoid], lines: [] }])),
    excluded: [], artifacts: ['case.xlsx'], files: { pass: pass ? { sha256: pass.sha256 } : null, unsuccessful: null },
    logs: Object.fromEntries(lost.map((c) => [c.autoid, { reference: `src:${HEX('c')}`, job: HEX('2'), text: 'device output' }])),
    passAudit: { markers: 2, read: 1, downgraded: 0, wordless: 0 },
    placedLast: { pass: [], unsuccessful: [] },
    scope: { words: 'the scope words', cases: cases.map((c) => c.autoid), outOfScope: outside(...others), totalCases: cases.length + others.length },
    userRulings: Object.fromEntries(lost.map((c) => [c.autoid, [{ source: 'scope.md', target: c.autoid, ruling: 'ruling' }]])),
    unsent: [],
    checkpoints: { [cases[0].autoid]: [{ expectation: 'e', rationale: 'r' }] },
    rewrites: Object.fromEntries(lost.map((c) => [c.autoid, [{ original: 'o', rewritten: 'w', reason: 'r' }]])),
    replacements: { [cases[0].autoid]: [{ case: 'old', bed: 'new' }] },
    claims: { [cases[0].autoid]: [{ case: 'claimed', bed: 'claimed' }] },
    unmet: { [cases[0].autoid]: ['precondition'] },
    clarificationBatch: lost.length ? { schema: 'clarification-batch@1', count: lost.length, questions: lost.map((c) => ({ autoid: c.autoid, title: titles[c.autoid], plan_run: RUN(20 + number), requirement: 'q', missing: 'm' })) } : undefined,
    ...over,
  };
}
const FAILED_NOT_RUN = { ordinal: 1, run: RUN(3), job: HEX('3'), plan_run: RUN(13), by: { item: C, step: 1 }, reason: 'r', next_action: 'n' };
function scenario() {
  const one = scopeInput(1, [outcomeOf(A, 'accepted', [history(1, 'pass', 1)]), outcomeOf(B, 'failed', [history(2, 'fail', 2)])], PASS, [C, D, E, X], { placedLast: { pass: [{ autoid: A, channels: [] }], unsuccessful: [] } });
  const two = scopeInput(2, [outcomeOf(C, 'accepted', [history(1, 'pass', 3)]), outcomeOf(D, 'failed', [history(2, 'fail', 4)], { not_executed: [FAILED_NOT_RUN] })], PASS_C, [A, B, E, X], {
    passAudit: { markers: null, read: 3, downgraded: 1, wordless: 2 }, placedLast: { pass: [], unsuccessful: [{ autoid: D, channels: [] }] }, repeats: { delivery: 'delivery-1', startedAt: null },
    unsent: [{ run: RUN(5), job: HEX('5'), plan_run: RUN(15), sha256: HEX('5'), items: [D], missing_facts: [] }],
  });
  const reason = `流水线停下：${RUN(1)} 里的测试环境没有答复`;
  const args = {
    name: 'final', generatedAt: '2026-12-20 12:00', build: 'BUILD', judge: 'plumb' as const,
    selection: { words: 'the scope words', cases: [A, B, C, D, E] },
    scopes: [{ scope: 1, input: one, dispatches: 2 }, { scope: 2, input: two, dispatches: 2 }, { scope: 3, cases: [E], reasons: [reason] }],
    parts: [PASS, PASS_C], placed: { unsuccessful: [{ autoid: D, channels: [] }] }, files: { pass: { sha256: HEX('9') }, unsuccessful: null }, artifacts: ['case.xlsx', 'delivery.json'], composedHead: ['a line of the head'],
  };
  return { one, two, args, reason };
}

test('the inputs of the scopes become one: the cases in the order of the selection, the test executions numbered across scopes, the totals counted again', () => {
  const { one, two, args, reason } = scenario();
  const before = structuredClone([one, two]);
  const merged = mergeReportInputs(args);
  assert.deepEqual([one, two], before, 'the inputs of the scopes are not changed');
  const cases = merged.assembly.cases;
  assert.deepEqual(cases.map((c) => [c.autoid, c.status]), [[A, 'accepted'], [B, 'failed'], [C, 'accepted'], [D, 'failed'], [E, 'unrun']]);
  assert.deepEqual(cases.map((c) => c.history.map((row) => row.ordinal)), [[1], [2], [3], [4], []], 'the second scope numbers its test executions after the two of the first');
  assert.deepEqual(cases[3].not_executed?.map((row) => row.ordinal), [3]);
  assert.deepEqual(cases[4], { autoid: E, status: 'unrun', history: [], unwritten: true });
  assert.deepEqual(merged.assembly.totals, { cases: 5, accepted: 2, failed: 2, unsettled: 0, unrun: 1 });
  assert.deepEqual(merged.assembly.unsuccessful, { items: [B, D], sources: { [B]: { plan_run: RUN(21), run: RUN(1) }, [D]: { plan_run: RUN(22), run: RUN(2) } } });
  assert.equal(merged.assembly.pass, PASS_C);
  assert.deepEqual(merged.assembly.passRuns, [PASS, PASS_C]);
  assert.deepEqual(merged.scope, { words: 'the scope words', cases: [A, B, C, D, E], outOfScope: [{ autoid: X, title: titles[X] }], totalCases: 6 });
  assert.deepEqual(Object.keys(merged.originals).sort(), [A, B, C, D, E, X].sort(), 'the titles of the cases outside the selection are kept as one delivery keeps them');
  assert.deepEqual(merged.originals[E], { title: titles[E], lines: [] }, 'the title of a case that was never written is the one the other scopes list for it');
  assert.ok(merged.excluded.includes(E));
  assert.deepEqual(Object.keys(merged.notes.cases).sort(), [B, D, E].sort());
  assert.deepEqual(merged.notes.cases[E], unwrittenNote(reason));
  assert.ok(!/run_[a-z0-9]{26}/.test(JSON.stringify(merged.notes.cases[E])), 'the reason carries no run number');
});

test('one scope merged alone reads as it did in its own delivery: the same report, the same failures, the same junit file', () => {
  const { one } = scenario();
  const alone = mergeReportInputs({ name: one.name, generatedAt: one.generatedAt, build: one.build, judge: one.judge, selection: { words: one.scope!.words, cases: [A, B] }, scopes: [{ scope: 1, input: one, dispatches: 2 }], parts: [PASS], placed: { pass: one.placedLast?.pass, unsuccessful: one.placedLast?.unsuccessful ?? [] }, files: one.files, artifacts: one.artifacts });
  assert.equal(junitXmlReport({ ...alone, suiteName: 'suite' }), junitXmlReport({ ...one, suiteName: 'suite' }));
  assert.equal(unsuccessfulReport(alone), unsuccessfulReport(one));
  assert.equal(deliveryReport(alone), deliveryReport(one));
});

test('the report input a scope kept is read back as it was, and one that is not a report input is refused with the position of the file', () => {
  const { one } = scenario();
  const ref = { scope: 1, directory: '', delivery: 'delivery-1' };
  assert.deepEqual(readScopeInput(JSON.parse(JSON.stringify(one)), ref), one);
  for (const bad of [{ ...one, notes: 3 }, { ...one, assembly: { cases: [{ autoid: A }] } }, { ...one, assembly: { cases: [{ autoid: A, status: 'accepted' }] } }, { ...one, files: undefined }, { ...one, excluded: [1] }, null]) assert.throws(() => readScopeInput(bad, ref), refused('delivery-1/delivery-input.json'));
});

test('the reports are made from the one input like from any other: every case is in the junit file, and the cases that did not pass are in both reports', () => {
  const merged = mergeReportInputs(scenario().args);
  assert.equal((junitXmlReport(merged).match(/<testcase /g) ?? []).length, 5);
  const failures = unsuccessfulReport(merged), report = deliveryReport(merged);
  for (const id of [B, D, E]) { assert.ok(failures.includes(id), id); assert.ok(report.includes(id), id); }
});

test('what the scopes say per case is joined, what is counted is added, and what belongs to one delivery directory is dropped', () => {
  const { args } = scenario();
  const merged = mergeReportInputs(args) as Input;
  assert.deepEqual(Object.keys(merged.checkpoints!).sort(), [A, C].sort());
  assert.deepEqual(Object.keys(merged.claims!).sort(), [A, C].sort());
  assert.deepEqual(Object.keys(merged.unmet!).sort(), [A, C].sort());
  assert.deepEqual(Object.keys(merged.replacements!).sort(), [A, C].sort());
  assert.deepEqual(Object.keys(merged.rewrites!).sort(), [B, D].sort());
  assert.deepEqual(Object.keys(merged.userRulings!).sort(), [B, D].sort());
  assert.deepEqual(Object.keys(merged.logs).sort(), [B, D].sort());
  assert.deepEqual(merged.clarificationBatch?.questions.map((q) => q.autoid), [B, D]);
  assert.equal(merged.clarificationBatch?.count, 2);
  assert.deepEqual(merged.passAudit, { markers: 2, read: 4, downgraded: 1, wordless: 2 });
  assert.equal(merged.unsent?.length, 1);
  assert.deepEqual(merged.placedLast, { pass: [{ autoid: A, channels: [] }], unsuccessful: [{ autoid: D, channels: [] }] }, 'the workbooks as they were executed keep the cases they placed last; the unsuccessful volume is the final step\'s own');
  assert.deepEqual(mergeReportInputs({ ...args, placed: { pass: [], unsuccessful: [] } }).placedLast, { pass: [], unsuccessful: [] });
  assert.deepEqual([merged.name, merged.generatedAt, merged.build, merged.judge, merged.files, merged.artifacts], [args.name, args.generatedAt, args.build, args.judge, args.files, args.artifacts]);
  assert.equal((merged as Input).composedHead, args.composedHead);
  assert.equal(merged.repeats, undefined, 'the final delivery repeats no earlier delivery of a directory');
});

test('no field of the report input is dropped on the way: a maximal input keeps every field but the one that is dropped on purpose', () => {
  const merged = mergeReportInputs(scenario().args);
  assert.deepEqual(MERGED_FIELDS.filter((field) => !(field in merged)), ['repeats']);
});

test('the numbering of the test executions goes on from scope to scope, and a scope that was never written does not move it', () => {
  const one = scopeInput(1, [outcomeOf(A, 'accepted', [history(1, 'pass', 1)]), outcomeOf(B, 'failed', [history(2, 'fail', 2)])], PASS, [C, D, E, X]);
  const two = scopeInput(2, [outcomeOf(C, 'accepted', [history(1, 'pass', 3)])], PASS_C, [A, B, D, E, X]);
  const four = scopeInput(4, [outcomeOf(D, 'failed', [history(1, 'fail', 4)])], null, [A, B, C, E, X]);
  const merged = mergeReportInputs({ name: 'n', generatedAt: 'g', build: null, selection: { words: 'w', cases: [A, B, C, E, D] }, files: { pass: null, unsuccessful: null }, placed: { unsuccessful: [] }, parts: [PASS, PASS_C],
    scopes: [{ scope: 1, input: one, dispatches: 2 }, { scope: 2, input: two, dispatches: 1 }, { scope: 3, cases: [E], reasons: ['停下'] }, { scope: 4, input: four, dispatches: 1 }] });
  assert.deepEqual(merged.assembly.cases.map((c) => [c.autoid, c.history.map((row) => row.ordinal)]), [[A, [1]], [B, [2]], [C, [3]], [E, []], [D, [4]]]);
  assert.deepEqual(merged.assembly.passRuns, [PASS, PASS_C]);
  assert.equal(mergeReportInputs({ name: 'n', generatedAt: 'g', build: null, selection: { words: 'w', cases: [A, B] }, files: { pass: null, unsuccessful: null }, placed: { unsuccessful: [] }, parts: [PASS], scopes: [{ scope: 1, input: one, dispatches: 2 }] }).assembly.passRuns, undefined, 'one executed workbook is no list of workbooks');
});

test('scopes that do not add up to the selection are refused with the case', () => {
  const { args, one } = scenario();
  const again = { ...args, scopes: [...args.scopes, { scope: 4, input: one, dispatches: 2 }] };
  assert.throws(() => mergeReportInputs(again), refused(`/scopes/4/cases/${A}`), 'a case two scopes deliver');
  assert.throws(() => mergeReportInputs({ ...args, selection: { words: 'w', cases: [A, C, D, E] } }), refused(`/scopes/1/cases/${B}`), 'a case outside the selection');
  assert.throws(() => mergeReportInputs({ ...args, selection: { words: 'w', cases: [A, B, C, D, E, X] } }), refused(`/cases/${X}`), 'a selected case no scope reports');
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
const PARTS = [{ scope: 1, items: [A, B], path: 'delivery-4/case.xlsx', file: 'case-1.xlsx' }, { scope: 2, items: [C, D, E], path: 'compile-scopes/2/delivery-1/case.xlsx', file: 'case-2.xlsx' }, { scope: 3, items: [X, '99', '98', '97'], path: 'compile-scopes/3/delivery-2/case.xlsx', file: 'case.xlsx' }];
test('the head says how case.xlsx was made: one line for each part, the reason of each workbook that was not put together, and no run number or digest', () => {
  const merged = compositionLines({ mode: 'merged', parts: PARTS });
  for (const part of PARTS) {
    const named = merged.filter((line) => line.includes(part.path));
    assert.equal(named.length, 1, part.path);
    assert.ok(named[0].includes(String(part.items.length)));
  }
  const reasons = [{ reason: 'conflict' as const, conflicts: volumeProblems([recipe(A, [BOOT_ON]), recipe(B, [RELOAD])]) }, { reason: 'identity' as const }, { reason: 'refused' as const, fact: '生成工具的原话' }, { reason: 'generator' as const }];
  const apart = compositionLines({ mode: 'executed_parts', parts: PARTS, reasons });
  for (const reason of reasons) assert.equal(apart.filter((line) => line.includes(reasonText(reason))).length, 1);
  for (const part of PARTS) assert.equal(apart.filter((line) => line.includes(part.path) && line.includes(part.file)).length, 1, 'the executed workbook and its name in the final delivery');
  assert.notDeepEqual(merged, apart);
  for (const line of [...merged, ...apart]) assert.ok(!/[0-9a-f]{64}|run_[a-z0-9]{26}/.test(line), line);
  assert.deepEqual(compositionLines({ mode: 'merged', parts: PARTS.slice(0, 1) }), [], 'one workbook ran as a whole: the usual line says so');
  assert.deepEqual(compositionLines({ mode: 'executed_parts', parts: [], reasons }), []);
});

test('an unsuccessful volume that could not be made is said, whether the pass volume is several workbooks, one or none, except when a managed execution has none by rule', () => {
  const generator: SkippedVolume = { file: false, why: 'generator', fact: '' }, refusedOne: SkippedVolume = { file: false, why: 'refused', fact: '生成工具的原话' };
  const lost = (skipped: SkippedVolume) => ({ count: 7, skipped });
  assert.equal(unsuccessfulSkipLine(undefined), null, 'it was written, or there is none');
  assert.equal(unsuccessfulSkipLine(lost({ file: false, why: 'managed', fact: '' })), null);
  const lines = [generator, refusedOne].map((skipped) => unsuccessfulSkipLine(lost(skipped)));
  for (const line of lines) assert.ok(line !== null && line.includes('7'), 'it says how many cases have no file');
  assert.notEqual(lines[0], lines[1], 'the two reasons are told apart');
  const base = compositionLines({ mode: 'merged', parts: PARTS });
  for (const [at, skipped] of [generator, refusedOne].entries()) {
    assert.deepEqual(compositionLines({ mode: 'merged', parts: PARTS, unsuccessful: lost(skipped) }), [...base, lines[at]], 'the lines of several workbooks end with it, once');
    assert.deepEqual(compositionLines({ mode: 'merged', parts: PARTS.slice(0, 1), unsuccessful: lost(skipped) }), [], 'one workbook keeps the usual head; the line is the tool\'s to print');
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
test('pass_volume of the final delivery says what each form is made of, with the run, job and digest of the Hub', () => {
  const [one, two] = [verified(1, PASS), verified(2, PASS_C, 'compile-scopes/2')];
  assert.equal(passVolumeRecord({ kind: 'none' }), null);
  assert.equal(passVolumeRecord({ kind: 'stop', reasons: [] }), null);
  assert.deepEqual(passVolumeRecord({ kind: 'single', part: one }), { file: 'case.xlsx', sha256: PASS.sha256, run: PASS.run, job: PASS.job, plan_run: PASS.plan_run, items: [A], executed_as_whole: true, source: { scope: 1, delivery: 'delivery-1', file: 'case.xlsx' } });
  const plan = planMergedVolume([regeneration(1, [[A, [STORE]]]), regeneration(2, [[C, [SHOW]]])], [A, C]);
  assert.ok(plan.merge);
  if (!plan.merge) return;
  const record = passVolumeRecord({ kind: 'merged', parts: [one, two], merged: plan }) as Record<string, unknown>;
  assert.deepEqual(record.composed_of, [
    { scope: 1, delivery: 'delivery-1', file: 'case.xlsx', sha256: PASS.sha256, run: PASS.run, job: PASS.job, plan_run: PASS.plan_run, items: [A] },
    { scope: 2, delivery: 'delivery-1', file: 'case.xlsx', sha256: PASS_C.sha256, run: PASS_C.run, job: PASS_C.job, plan_run: PASS_C.plan_run, items: [C] },
  ]);
  assert.deepEqual([record.file, record.sha256, record.items, record.executed_as_whole, record.checks], ['case.xlsx', plan.sha256, [A, C], false, plan.checks]);
  assert.deepEqual(record.moved_tail, plan.moved, 'the cases placed last are said once they exist');
  const bytes = [Buffer.from('1'), Buffer.from('2')], jobs = [{ ...PASS, sha256: sha256(bytes[0]) }, { ...PASS_C, sha256: sha256(bytes[1]) }];
  const made = executedWorkbooks(jobs.map((dispatch, at) => ({ dispatch, bytes: bytes[at] })));
  assert.ok(made.ok);
  if (!made.ok) return;
  const apart = passVolumeRecord({ kind: 'executed_parts', parts: [verified(1, jobs[0]), verified(2, jobs[1], 'compile-scopes/2')], reasons: [{ reason: 'generator' }] }, made) as Record<string, unknown>;
  assert.deepEqual((apart.workbooks as Array<Record<string, unknown>>).map((one) => [one.file, one.scope, one.delivery, one.run]), [['case-1.xlsx', 1, 'delivery-1', PASS.run], ['case.xlsx', 2, 'delivery-1', PASS_C.run]]);
  assert.deepEqual([apart.runs, apart.items, apart.not_merged], [[PASS.run, PASS_C.run], [A, C], [{ reason: 'generator' }]]);
  assert.throws(() => passVolumeRecord({ kind: 'executed_parts', parts: [one, two], reasons: [] }), TypeError);
});

test('the head is made from what the pass volume turned out to be: lines for several workbooks, none for one, nothing, or a stop', () => {
  const [one, two] = [verified(1, PASS), verified(2, PASS_C, 'compile-scopes/2')];
  const plan = planMergedVolume([regeneration(1, [[A, [SHOW]]]), regeneration(2, [[C, [SHOW]]])], [A, C]);
  assert.ok(plan.merge);
  if (!plan.merge) return;
  const merged = compositionOf({ kind: 'merged', parts: [one, two], merged: plan });
  assert.deepEqual(merged?.parts.map((part) => [part.scope, part.items, part.path]), [[1, [A], 'delivery-1/case.xlsx'], [2, [C], 'compile-scopes/2/delivery-1/case.xlsx']]);
  assert.equal(merged?.mode, 'merged');
  const bytes = [Buffer.from('1'), Buffer.from('2')], jobs = [{ ...PASS, sha256: sha256(bytes[0]) }, { ...PASS_C, sha256: sha256(bytes[1]) }];
  const made = executedWorkbooks(jobs.map((dispatch, at) => ({ dispatch, bytes: bytes[at] })));
  assert.ok(made.ok);
  if (!made.ok) return;
  const apart = compositionOf({ kind: 'executed_parts', parts: [verified(1, jobs[0]), verified(2, jobs[1], 'compile-scopes/2')], reasons: [{ reason: 'identity' }] }, made, { count: 1, skipped: { file: false, why: 'generator', fact: '' } });
  assert.deepEqual(apart?.parts.map((part) => part.file), ['case-1.xlsx', 'case.xlsx'], 'the names in the final delivery');
  assert.deepEqual(apart?.reasons, [{ reason: 'identity' }]);
  assert.equal(apart?.unsuccessful?.count, 1);
  const nothing: PassVolumeChoice[] = [{ kind: 'none' }, { kind: 'single', part: one }, { kind: 'stop', reasons: [] }];
  for (const choice of nothing) assert.equal(compositionOf(choice), null);
  assert.throws(() => compositionOf({ kind: 'executed_parts', parts: [one, two], reasons: [] }), TypeError);
});

test('what delivery.json takes from the scopes: the dispatches in scope order, the progress and the audit added up, the cases verbatim', () => {
  const { args } = scenario();
  const first = readScopeReceipt(receiptOf([PASS], { cases: [{ autoid: A, status: 'accepted' }, { autoid: B, status: 'failed' }] }), { scope: 1, directory: '', delivery: 'delivery-1' });
  const second = readScopeReceipt(receiptOf([PASS_C], { cases: [{ autoid: C, status: 'accepted' }, { autoid: D, status: 'failed', not_executed: [FAILED_NOT_RUN], dispatches: [{ run: RUN(4), job: HEX('4'), verdict: 'fail' }] }], pass_audit: { markers: null, read: 1, downgraded: [], wordless: 2 } }), REF);
  const receipts = [first, second];
  assert.deepEqual(finalDispatches(receipts).map((d) => d.run), [PASS.run, PASS_C.run]);
  assert.deepEqual(sumProgress(receipts, 1), { original: 2 + 2 + 1, compiled: 4, executed: 4, runner_passed: 2, confirmed: 2, delivered: 2 }, 'the case that was never written counts as a case and nothing else');
  assert.deepEqual(mergedPassAudit(receipts), { markers: 2, read: 5, downgraded: first.passAudit.downgraded, wordless: 3 });
  const merged = mergeReportInputs(args);
  const cases = finalCases(merged, receipts);
  assert.equal(cases.length, 5);
  assert.equal(cases[0], first.cases[0], 'a delivered case is carried as its scope wrote it');
  assert.deepEqual(second.cases[1].not_executed, [FAILED_NOT_RUN], 'the receipt of the scope is not changed');
  assert.deepEqual(cases[3].not_executed, merged.assembly.cases[3].not_executed, 'a test execution that did not run has one number: the one the report gives it');
  assert.deepEqual((cases[3].not_executed as Array<{ ordinal: number }>).map((row) => row.ordinal), [FAILED_NOT_RUN.ordinal + 2], 'the two test executions of the first scope come before it');
  assert.equal(cases[3].dispatches, second.cases[1].dispatches, 'the rest of a delivered case stays as its scope wrote it');
  assert.deepEqual([cases[4].autoid, cases[4].status, cases[4].verdict, cases[4].dispatches, cases[4].title], [E, 'unrun', 'none', [], titles[E]], 'the case that was never written keeps its title');
  const lost = unsuccessfulVolumeRecord(merged, new Map([[B, 1], [D, 2]]), null);
  assert.deepEqual(lost, { items: [{ autoid: B, plan_run: RUN(21), run: RUN(1), scope: 1 }, { autoid: D, plan_run: RUN(22), run: RUN(2), scope: 2 }], dispatched: false });
  const written = planUnsuccessfulVolume([{ autoid: B, plan_run: RUN(21) }], new Map([[RUN(21), regeneration(21, [[B, [SHOW]]])]]));
  assert.ok(written.file);
  if (!written.file) return;
  assert.equal((unsuccessfulVolumeRecord(merged, new Map(), written) as Record<string, unknown>).sha256, written.sha256);
  assert.equal(unsuccessfulVolumeRecord({ ...merged, assembly: { ...merged.assembly, unsuccessful: null } }, new Map(), null), null);});

test('the note of a case that was never written carries the reason the pipeline recorded, without a record number', () => {
  const note = unwrittenNote(`停下了，见 ${RUN(7)} 和 src:${HEX('1')}\n第二行`);
  assert.deepEqual(Object.keys(note).sort(), ['cause', 'judged', 'remedy']);
  for (const text of Object.values(note)) assert.ok(typeof text === 'string' && !/run_[a-z0-9]{26}|src:[0-9a-f]{64}|\n/.test(text));
  assert.notDeepEqual(unwrittenNote(''), unwrittenNote('另一个原因'), 'a reason that was not recorded is not another reason');
});
