import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTOIDS, recipe } from '../testing/channels.ts';
import { volumeOrder } from './channels.ts';
import { deliveryReport, junitXmlReport, keptInputBytes, rootCause, unsuccessfulReport, type CaseOutcome, type Dispatch, type ReportInput, type Status } from './delivery.ts';
import { GenerationError, generateWorkbookSet, type GenerationInput } from './generate.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import {
  MERGED_FIELDS, choosePassVolume, compositionLines, compositionOf, finalCases, finalDispatches, finalSummary, isManaged,
  mergeReportInputs, mergedPassAudit, partProblems, passVolumeRecord, planMergedVolume, planUnsuccessfulVolume, readScopeInput, readScopeReceipt,
  refusePart, selectionWords, sumProgress, unsuccessfulVolumeRecord, unwrittenNote, type ExecutedPart,
  type PartRecipes, type PassVolumeChoice, type ScopeRef, type VerifiedPart,
} from './scope-delivery.ts';
import { initialSchedule, recordDelivery } from './compile-schedule.ts';
import { leftOut, STOPS, type StopKind } from './stop-words.ts';
import { stopCause } from './root-cause.ts';
import { CallFailure } from './text.ts';

const [A, B, C, D, E] = AUTOIDS;
const X = '990000000000000049';
const SHOW = 'show pool', STORE = 'demo store file backup';
const RUN = (k: number): string => `run_${String(k).padStart(26, '0')}`;
const HEX = (digit: string): string => digit.repeat(64);
const refused = (path: string) => (error: unknown): boolean => error instanceof CallFailure && error.category === 'invalid_parameters' && error.path === path;

/** A settled test execution as the Hub reports it: every case passed. */
const dispatchOf = (k: number, items: string[], over: Partial<Dispatch> = {}): Dispatch => ({ run: RUN(k), job: HEX(String(k)), plan_run: RUN(k + 10), sha256: HEX('abcdef'[k - 1]), items, rows: items.map((item) => ({ item, verdict: 'pass' })), ...over });
const partOf = (scope: number, dispatch: Dispatch, file = 'case.xlsx', delivery = 'delivery-1', directory = ''): ExecutedPart => ({
  file, sha256: dispatch.sha256, job: dispatch.job, run: dispatch.run, plan_run: dispatch.plan_run, items: [...dispatch.items], scope, delivery: [directory, delivery].filter(Boolean).join('/'), path: [directory, delivery, file].filter(Boolean).join('/'),
});
const verified = (scope: number, dispatch: Dispatch, directory = ''): VerifiedPart => ({ part: partOf(scope, dispatch, 'case.xlsx', 'delivery-1', directory), dispatch });

/** The recipes of one executed workbook: cases of one plan run. */
const recipesOf = (plan: number, cases: Array<[string, string[]]>): GenerationInput[] => cases.map(([autoid, lines]) => ({ ...recipe(autoid, lines), plan_run: RUN(plan) }));
/** An executed workbook of a scope: the recipes of its plan run, and the Hub's settled job of exactly the workbook they generate. */
function executed(scope: number, plan: number, cases: Array<[string, string[]]>, directory = ''): PartRecipes {
  const recipes = recipesOf(plan, cases);
  const dispatch = dispatchOf(scope, cases.map(([autoid]) => autoid), { sha256: sha256(generateWorkbookSet(recipes)), plan_run: RUN(plan) });
  return { verified: verified(scope, dispatch, directory), recipes };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
/** The name the delivery of a scope gives its workbooks, the one with the most cases first (put-together.ts). */
const deliveredName = (at: number): string => (at === 0 ? 'case.xlsx' : `case-${at}.xlsx`);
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
      : { workbooks: parts.map((part, at) => ({ file: deliveredName(at), sha256: part.sha256, job: part.job, run: part.run, plan_run: part.plan_run, items: part.items })), runs: parts.map((part) => part.run), items },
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
  assert.equal(single.parts[0].delivery, 'compile-scopes/2/delivery-1');
  const several = readScopeReceipt(receiptOf([d1, d2]), { scope: 1, directory: '', delivery: 'delivery-3' });
  assert.deepEqual(several.parts.map((part) => [part.file, part.path, part.items]), [['case.xlsx', 'delivery-3/case.xlsx', [A, B]], ['case-1.xlsx', 'delivery-3/case-1.xlsx', [C]]]);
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
  // A job retried with the same workbook must not silently replace the one whose results the scope delivered.
  assert.deepEqual(partProblems(part, { ...job, job: HEX('e') }, job.sha256), [{ kind: 'binding' }]);
  assert.deepEqual(partProblems({ ...part, plan_run: RUN(85) }, job, job.sha256), [{ kind: 'binding' }]);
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
test('executed workbooks of several scopes are put together in the order of the selection, and the file is what the generator writes for them', () => {
  const first = executed(1, 11, [[C, [SHOW]], [A, [SHOW]]]), second = executed(2, 12, [[B, [STORE]], [E, [SHOW]]], 'compile-scopes/2');
  const selection = [A, B, C, D, E];
  const plan = planMergedVolume([first, second], selection);
  const inOrder = [...first.recipes, ...second.recipes].sort((a, b) => selection.indexOf(a.fields.autoid) - selection.indexOf(b.fields.autoid));
  assert.deepEqual(plan.items, [A, B, C, E]);
  assert.equal(plan.sha256, sha256(generateWorkbookSet(inOrder, { merged: true })));
  assert.equal(sha256(plan.bytes), plan.sha256);
  assert.deepEqual(plan.moved, volumeOrder(inOrder).moved);
  assert.deepEqual(plan.moved.map((row) => row.autoid), [B], 'a case that leaves state behind is placed last, and the record says so');
});

test('a part whose plan run does not give the workbook that was executed is refused with the position of its file', () => {
  const first = executed(1, 11, [[A, [SHOW]]]), second = executed(2, 12, [[B, [SHOW]]], 'compile-scopes/2');
  assert.ok(planMergedVolume([first, second], [A, B]).bytes.length > 0);
  const path = second.verified.part.path;
  const otherJob = { ...second, verified: { ...second.verified, dispatch: { ...second.verified.dispatch, sha256: HEX('f') } } };
  assert.throws(() => planMergedVolume([first, otherJob], [A, B]), refused(path), 'the job ran another file');
  // The executed digest must name precisely the recipes that the Hub's job reports.
  const extra = executed(2, 12, [[B, [SHOW]], [C, [SHOW]]], 'compile-scopes/2');
  extra.verified.dispatch.items = [B];
  extra.verified.dispatch.rows = [{ item: B, verdict: 'pass' }];
  extra.verified.part.items = [B];
  assert.throws(() => planMergedVolume([first, extra], [A, B, C]), refused(path));
  const otherPlan = { ...second, recipes: recipesOf(12, [[B, [SHOW, SHOW]]]) };
  assert.throws(() => planMergedVolume([first, otherPlan], [A, B]), refused(path), 'the plan run gives other recipes');
});

test('what the generator refuses is not caught: the cases that do not fit the template together, and a case in two parts, raise its own refusal', () => {
  const lines = Array.from({ length: 40 }, () => SHOW);
  const first = executed(1, 11, [[A, lines]]), second = executed(2, 12, [[B, lines]], 'compile-scopes/2');
  for (const part of [first, second]) assert.ok(generateWorkbookSet([...part.recipes]).length > 0, 'each fits the template alone');
  const generator = (error: unknown): boolean => error instanceof GenerationError;
  assert.throws(() => planMergedVolume([first, second], [A, B]), generator);
  assert.throws(() => planMergedVolume([executed(1, 11, [[A, [SHOW]]]), executed(2, 12, [[A, [SHOW]]], 'compile-scopes/2')], [A]), generator);
});

test('the pass volume is nothing, the one workbook as it ran, or the merged file', () => {
  const first = executed(1, 11, [[A, [SHOW]]]), second = executed(2, 12, [[B, [SHOW]]], 'compile-scopes/2');
  const [one, two] = [first.verified, second.verified];
  const must = (): never => assert.fail('the merge is not asked for');
  assert.deepEqual(choosePassVolume([], must), { kind: 'none' });
  assert.deepEqual(choosePassVolume([one], must), { kind: 'single', part: one });
  const merged = planMergedVolume([first, second], [A, B]);
  assert.deepEqual(choosePassVolume([one, two], () => merged), { kind: 'merged', parts: [one, two], merged });
});

test('the unsuccessful volume is the last written case of each scope, in the order given; a managed execution has none, and what the generator refuses is not caught', () => {
  const p1 = recipesOf(1, [[B, [SHOW]], [X, [SHOW]]]), p2 = recipesOf(2, [[D, [STORE]]]);
  const sources = [{ autoid: B, plan_run: RUN(1) }, { autoid: D, plan_run: RUN(2) }];
  const made = planUnsuccessfulVolume(sources, new Map([[RUN(1), p1], [RUN(2), p2]]));
  assert.ok(made);
  if (!made) return;
  const chosen = [p1[0], p2[0]];
  assert.equal(made.sha256, sha256(generateWorkbookSet(chosen, { merged: true })));
  assert.equal(sha256(made.bytes), made.sha256);
  assert.deepEqual(made.moved, volumeOrder(chosen).moved);
  const managed = p2.map((one) => ({ ...one, fields: { ...one.fields, execution_context: { segment: null, identity: 'unit-a' } } }));
  assert.ok(isManaged(managed[0]) && !isManaged(p1[0]));
  assert.equal(planUnsuccessfulVolume(sources, new Map([[RUN(1), p1], [RUN(2), managed]])), null, 'no file for a managed execution, as in the delivery of one scope');
  const otherBuild = p2.map((one) => ({ ...one, build: 'Other_Build' }));
  assert.throws(() => planUnsuccessfulVolume(sources, new Map([[RUN(1), p1], [RUN(2), otherBuild]])), (error: unknown) => error instanceof GenerationError);
  assert.throws(() => planUnsuccessfulVolume(sources, new Map([[RUN(1), p1]])), refused(`/cases/${D}`), 'a plan run that nobody read');
  assert.throws(() => planUnsuccessfulVolume([{ autoid: A, plan_run: RUN(1) }], new Map([[RUN(1), p1]])), refused(`/cases/${A}`), 'no recipe of the case in its plan run');
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
const history = (ordinal: number, verdict: string, k: number): CaseOutcome['history'][number] => ({ ordinal, run: RUN(k), job: HEX(String(k)), verdict });
const outcomeOf = (autoid: string, status: Status, rows: CaseOutcome['history'], extra: Partial<CaseOutcome> = {}): CaseOutcome => ({ autoid, status, history: rows, ...extra });
type Input = ReportInput;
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
    fidelityJudges: Object.fromEntries(cases.map((c) => [c.autoid, 'blind' as const])),
    suspected: Object.fromEntries(lost.map((c) => [c.autoid, [{ round: 1, judged: 'j' }]])),
    replacements: { [cases[0].autoid]: [{ case: 'old', bed: 'new' }] },
    claims: { [cases[0].autoid]: [{ case: 'claimed', bed: 'claimed' }] },
    logins: { [cases[0].autoid]: ['合成账号'] },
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
  assert.deepEqual(cases[4], { autoid: E, status: 'unrun', history: [], unwritten: true, claims_by_program: ['judged', 'cause', 'root_cause', 'remedy'], ended: { by: 'program' } });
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
  assert.deepEqual(readScopeInput(JSON.parse(Buffer.from(keptInputBytes(one)).toString('utf8')), ref), one, 'what a delivery writes as delivery-input.json is what the final step reads');
  for (const bad of [{ ...one, notes: 3 }, { ...one, assembly: { cases: [{ autoid: A }] } }, { ...one, assembly: { cases: [{ autoid: A, status: 'accepted' }] } }, { ...one, files: undefined }, { ...one, excluded: [1] }, null]) assert.throws(() => readScopeInput(bad, ref), refused('delivery-1/delivery-input.json'));
});

test('the reports are made from the one input like from any other: every case is in the junit file, and the cases that did not pass are in both reports', () => {
  const merged = mergeReportInputs(scenario().args);
  assert.equal((junitXmlReport(merged).match(/<testcase /g) ?? []).length, 5);
  const failures = unsuccessfulReport(merged), report = deliveryReport(merged);
  for (const id of [B, D, E]) { assert.ok(failures.includes(id), id); assert.ok(report.includes(id), id); }
  for (const text of [failures, report]) assert.ok(text.includes(`| ${E} | ${titles[E]} | 这条用例的检查没有做完。 |\n\n`) || text.endsWith(`| ${E} | ${titles[E]} | 这条用例的检查没有做完。 |\n`), text);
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
  assert.deepEqual([merged.composed, mergeReportInputs({ ...args, composedHead: undefined }).composed], [['case.xlsx'], undefined]);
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
const PARTS = [{ scope: 1, items: [A, B], path: 'delivery-4/case-1.xlsx' }, { scope: 2, items: [C, D, E], path: 'compile-scopes/2/delivery-1/case.xlsx' }, { scope: 3, items: [X, '99', '98', '97'], path: 'compile-scopes/3/delivery-2/case.xlsx' }];
test('the list of files says how case.xlsx was made: one line for each executed workbook with the path where it stays, and no run number or digest', () => {
  const lines = compositionLines({ parts: PARTS });
  for (const part of PARTS) {
    const named = lines.filter((line) => line.includes(part.path));
    assert.equal(named.length, 1, part.path);
    assert.ok(named[0].includes(String(part.items.length)));
  }
  for (const line of lines) assert.ok(!/[0-9a-f]{64}|run_[a-z0-9]{26}/.test(line), line);
  assert.deepEqual(compositionLines({ parts: PARTS.slice(0, 1) }), [], 'one workbook ran as a whole: the usual line says so');
  assert.deepEqual(compositionLines({ parts: [] }), []);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
test('pass_volume of the final delivery says what each form is made of, with the run, job and digest of the Hub and where each executed workbook stays', () => {
  const first = executed(1, 11, [[A, [STORE]]]), second = executed(2, 12, [[C, [SHOW]]], 'compile-scopes/2');
  const [one, two] = [first.verified, second.verified];
  assert.equal(passVolumeRecord({ kind: 'none' }), null);
  const single = { file: 'case.xlsx', sha256: one.dispatch.sha256, run: one.dispatch.run, job: one.dispatch.job, plan_run: one.dispatch.plan_run, items: [A], executed_as_whole: true, source: { scope: 1, delivery: 'delivery-1', file: 'case.xlsx' } };
  assert.deepEqual(passVolumeRecord({ kind: 'single', part: one }), single);
  assert.deepEqual(passVolumeRecord({ kind: 'single', part: two })?.source, { scope: 2, delivery: 'compile-scopes/2/delivery-1', file: 'case.xlsx' });
  const placed = [{ autoid: A, channels: [] }];
  assert.deepEqual(passVolumeRecord({ kind: 'single', part: one }, placed), { ...single, moved_tail: placed }, 'the cases the scope placed last are said once they exist');
  const plan = planMergedVolume([first, second], [A, C]);
  assert.deepEqual(plan.moved.map((row) => row.autoid), [A]);
  assert.deepEqual(passVolumeRecord({ kind: 'merged', parts: [one, two], merged: plan }), {
    file: 'case.xlsx', sha256: plan.sha256, items: [A, C], executed_as_whole: false,
    composed_of: [
      { scope: 1, delivery: 'delivery-1', file: 'case.xlsx', sha256: one.dispatch.sha256, run: one.dispatch.run, job: one.dispatch.job, plan_run: one.dispatch.plan_run, items: [A] },
      { scope: 2, delivery: 'compile-scopes/2/delivery-1', file: 'case.xlsx', sha256: two.dispatch.sha256, run: two.dispatch.run, job: two.dispatch.job, plan_run: two.dispatch.plan_run, items: [C] },
    ],
    moved_tail: plan.moved,
  });
});

test('the head is made from what the pass volume turned out to be: lines for the merged file, none for one workbook or nothing', () => {
  const first = executed(1, 11, [[A, [SHOW]]]), second = executed(2, 12, [[C, [SHOW]]], 'compile-scopes/2');
  const [one, two] = [first.verified, second.verified];
  const merged = compositionOf({ kind: 'merged', parts: [one, two], merged: planMergedVolume([first, second], [A, C]) });
  assert.deepEqual(merged?.parts.map((part) => [part.scope, part.items, part.path]), [[1, [A], 'delivery-1/case.xlsx'], [2, [C], 'compile-scopes/2/delivery-1/case.xlsx']]);
  const nothing: PassVolumeChoice[] = [{ kind: 'none' }, { kind: 'single', part: one }];
  for (const choice of nothing) assert.equal(compositionOf(choice), null);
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
  const written = planUnsuccessfulVolume([{ autoid: B, plan_run: RUN(21) }], new Map([[RUN(21), recipesOf(21, [[B, [SHOW]]])]]));
  assert.ok(written);
  if (!written) return;
  assert.equal((unsuccessfulVolumeRecord(merged, new Map(), written) as Record<string, unknown>).sha256, written.sha256);
  assert.equal(unsuccessfulVolumeRecord({ ...merged, assembly: { ...merged.assembly, unsuccessful: null } }, new Map(), null), null);});

test('a case of a scope without a delivery keeps in delivery.json what the one who stopped it said, and only then is the reader sent there', () => {
  const state = { plan_run: RUN(1), recompose_run: RUN(2), cases: [{ autoid: A, title: '合成一', stage: 'excluded', excluded: STOPS.no_session, stopped: 'no managed session for segment-b', stop_kind: 'no_session' as const }, { autoid: B, stage: 'excluded', excluded: '测试执行没有发到设备' }] };
  const row = recordDelivery(initialSchedule({ subject: 's', product: 'p', build: 'b', booking: RUN(3), plan_run: RUN(1) }, { source: 'src:x', cases: [A, B], excluded: [], groups: [[A, B]], skipped: { duplicates: [], unnumbered: 0 } }), state).scopes[0]!;
  const input = mergeReportInputs({ name: 'delivery-final', generatedAt: '', build: 'b', selection: { words: 'w', cases: [A, B] }, scopes: [{ scope: 1, cases: row.cases, reasons: row.reasons!, excluded: row.excluded }], parts: [], files: { pass: null, unsuccessful: null }, placed: { unsuccessful: [] } });
  const [one, two] = finalCases(input, [], row.excluded) as Array<{ stopped?: unknown; model_claims: { remedy: string }; claims_by_program?: string[] }>;
  assert.deepEqual([one!.stopped, two!.stopped], [{ kind: 'no_session', said: 'no managed session for segment-b' }, undefined]);
  assert.deepEqual([one, two].map((made) => made!.model_claims.remedy.includes('delivery.json')), [true, false]);
  assert.deepEqual([one, two].map((made) => made!.claims_by_program), Array(2).fill(['judged', 'cause', 'root_cause', 'remedy']));
  assert.equal((one as { root_cause?: string }).root_cause, '测试环境没有这条用例需要的分区或账号。');
});

test('of a scope without a delivery too the report marks as a model\'s the causes that a model judged', () => {
  const stops: Array<[string, StopKind, string]> = [[A, 'no_session', 'no managed session for segment-b'], [B, 'audit_refused', '合成：审核的原话'], [C, 'writer_skipped', '测试环境里没有第二台设备'], [D, 'hub_unjudged', '合成：Hub 的答复']];
  const excluded = stops.map(([autoid, stop_kind, stopped]) => leftOut({ autoid, excluded: STOPS[stop_kind], stopped, stop_kind }));
  const input = mergeReportInputs({ name: 'delivery-final', generatedAt: '', build: 'b', selection: { words: 'w', cases: [A, B, C, D] }, scopes: [{ scope: 1, cases: [A, B, C, D], reasons: excluded.map(({ reason }) => reason), excluded }], parts: [], files: { pass: null, unsuccessful: null }, placed: { unsuccessful: [] } });
  assert.deepEqual(input.assembly.cases.map((outcome) => rootCause(input, outcome)), stops.map(([, kind, said], n) => ({ sentence: stopCause(kind, said), by: n === 1 || n === 2 ? 'model' : 'program', ...(n === 3 ? { compile_fault: true } : {}) })));
  assert.deepEqual(input.assembly.cases.map((outcome) => outcome.claims_by_program!.includes('root_cause')), [true, false, false, true], 'and the program does not claim it');
});

test('the note of a case that was never written carries the reason the pipeline recorded, without a record number', () => {
  const note = unwrittenNote(`停下了，见 ${RUN(7)} 和 src:${HEX('1')}\n第二行`);
  assert.deepEqual(Object.keys(note).sort(), ['cause', 'judged', 'remedy', 'root_cause']);
  for (const text of Object.values(note)) assert.ok(typeof text === 'string' && !/run_[a-z0-9]{26}|src:[0-9a-f]{64}|\n/.test(text));
  assert.notDeepEqual(unwrittenNote(''), unwrittenNote('另一个原因'), 'a reason that was not recorded is not another reason');
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
test('the receipt names the report input the scope kept and its digest, or says it kept none', () => {
  const d = dispatchOf(1, [A]);
  const kept = { file: 'delivery-input.json', sha256: HEX('a') };
  assert.deepEqual(readScopeReceipt(receiptOf([d], { input: kept }), REF).input, kept);
  assert.equal(readScopeReceipt(receiptOf([d]), REF).input, null, 'a delivery made without --keep-input');
  for (const bad of [{ file: 'delivery_report.md', sha256: HEX('a') }, { file: 'delivery-input.json', sha256: 'abc' }, 'delivery-input.json', null]) assert.throws(() => readScopeReceipt(receiptOf([d], { input: bad }), REF), refused(RECEIPT_PATH));
});

test('the lines of a merged case.xlsx stand in place of the line of a workbook that ran as a whole', () => {
  const { args } = scenario();
  const merged = mergeReportInputs(args), plain = { ...merged, composedHead: undefined };
  const said = deliveryReport(merged), unsaid = deliveryReport(plain);
  assert.ok(said.includes(args.composedHead[0]));
  assert.ok(!unsaid.includes(args.composedHead[0]));
  assert.equal(said.split('\n').length - unsaid.split('\n').length, args.composedHead.length - 1, 'one line of the head is replaced by the composed lines');
  const none = mergeReportInputs({ ...args, parts: [], files: { pass: null, unsuccessful: null }, composedHead: undefined });
  assert.ok(!deliveryReport(none).includes(args.composedHead[0]), 'with no case.xlsx there is no line about how it was made');
});

test('the scope the final report names is the words of the scope file, or the whole selection said with its counts', () => {
  const index = { cases: [A, B, C], scopes: [1, 2] };
  assert.equal(selectionWords({ ...index, words: 'the words of the member' }), 'the words of the member');
  const said = selectionWords(index);
  assert.ok(said.includes('3') && said.includes('2'));
});

test('delivery.json of the final delivery lists its scopes and says the merged file did not run as a whole; nothing in it is counted again', () => {
  const { args, reason } = scenario();
  const first = executed(1, 11, [[A, [SHOW]]]), second = executed(2, 12, [[C, [SHOW]]], 'compile-scopes/2');
  const choice: PassVolumeChoice = { kind: 'merged', parts: [first.verified, second.verified], merged: planMergedVolume([first, second], [A, C]) };
  const input = mergeReportInputs({ ...args, parts: [first.verified.dispatch, second.verified.dispatch], composedHead: compositionLines(compositionOf(choice)!) });
  const receipts = [
    readScopeReceipt(receiptOf([first.verified.dispatch], { cases: [{ autoid: A, status: 'accepted' }, { autoid: B, status: 'failed' }] }), { scope: 1, directory: '', delivery: 'delivery-1' }),
    readScopeReceipt(receiptOf([second.verified.dispatch], { cases: [{ autoid: C, status: 'accepted' }, { autoid: D, status: 'failed' }] }), REF),
  ];
  const scopes = [
    { scope: 1, cases: [A, B], delivery: 'delivery-1', sha256: HEX('1'), input_sha256: HEX('2') },
    { scope: 2, cases: [C, D], delivery: 'compile-scopes/2/delivery-1', sha256: HEX('3'), input_sha256: HEX('4') },
    { scope: 3, cases: [E], delivery: null, sha256: null, input_sha256: null, reasons: [reason] },
  ];
  const summary = finalSummary({ input, judge: 'plumb', generatedAt: '2026-12-20T03:00:00.000Z', receipts, scopes, choice, written: null }) as Record<string, any>;
  assert.equal(summary.schema, 'case-delivery@1');
  assert.deepEqual([summary.hints, summary.incomplete], [[], false]);
  assert.deepEqual(summary.totals, input.assembly.totals, 'the totals are the report\'s, counted once over the whole selection');
  assert.deepEqual(summary.scopes.map((row: { scope: number; delivery: string | null; unwritten?: true }) => [row.scope, row.delivery, row.unwritten]), [[1, 'delivery-1', undefined], [2, 'compile-scopes/2/delivery-1', undefined], [3, null, true]]);
  assert.equal(summary.scopes[2].reasons.length, 1);
  assert.equal(summary.scopes[0].input_sha256, HEX('2'));
  assert.equal('input_sha256' in summary.scopes[2], false);
  assert.deepEqual(summary.dispatches.map((d: { run: string }) => d.run), [first.verified.dispatch.run, second.verified.dispatch.run], 'the test executions of the scopes, one scope after the other');
  assert.equal(summary.pass_volume.executed_as_whole, false);
  assert.equal(summary.pass_volume.composed_of.length, 2);
  assert.deepEqual(summary.pass_volume.composed_of.map((row: { scope: number; delivery: string }) => [row.scope, row.delivery]), [[1, scopes[0].delivery], [2, scopes[1].delivery]]);
  assert.equal(summary.in_scope_total, 5);
  assert.deepEqual(summary.cases.map((c: { autoid: string }) => c.autoid), [A, B, C, D, E]);
  assert.equal(summary.unsuccessful_volume.dispatched, false);
  assert.deepEqual(summary.unsuccessful_volume.items.map((row: { autoid: string; scope: number | null }) => [row.autoid, row.scope]), [[B, 1], [D, 2]]);
  assert.deepEqual(summary.artifacts, input.artifacts);
});
