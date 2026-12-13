import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessWorkbookScopes, compileScopes, pendingScopes, workbookScopes } from './compile-capacity.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { PROFILE_DOC } from './test-support.ts';
import { generateWorkbookSet, GenerationError } from './generate.ts';
import { readWorkbook } from './workbook.ts';
import { generationFixture } from '../testing/workbook.ts';
import { coreModel } from '../testing/workbook-model.ts';
import { templateDocument } from '../testing/template.ts';
import { readMindmapCases } from './generated/skills/mindmap-format/case-structure/index.ts';
import { compileMindmap } from '../testing/tool-projection.ts';
import DISPATCH from '../policies/dispatch.json' with { type: 'json' };
import { CallFailure } from './text.ts';

const ids = (n: number) => Array.from({ length: n }, (_, i) => String(990000000000000000n + BigInt(i)));
function read(cases: string[]) {
  const { model, sha256 } = compileMindmap(cases);
  return readMindmapCases({ model, sha256 });
}

test('a selection larger than one scope or 64 batches preserves its original digest, order and complete coverage', () => {
  const cases = ids(1025), report = read(cases), original = 'a'.repeat(64);
  const scope = { words: '选中这些用例', cases: cases.toReversed() };
  const input = { report: { ...report, normalization: { before_sha256: original, after_sha256: report.source_sha256 } }, scope, words: '原始范围' };
  const result = compileScopes({ ...input, maxItems: 8 });
  assert.equal(result.source, 'src:' + original);
  assert.equal(result.scopes.length, 129);
  assert.ok(result.scopes.every(part => part.cases.length <= 8 && part.words === scope.words));
  assert.deepEqual(result.scopes.flatMap(part => part.cases), cases);
  assert.deepEqual(result.cases, cases);
  assert.equal(compileScopes({ ...input, maxItems: 1024 }).scopes[0].cases.length, DISPATCH.max_items);
  assert.throws(() => compileScopes({ ...input, report: { ...input.report, source_sha256: 'b'.repeat(64) } }), CallFailure);
});

test('explicit exclusions are applied inside the selection and other cases stay outside its scope', () => {
  const cases = ids(6), report = read(cases), scope = { words: '第二到第五条', cases: cases.slice(1, 5) };
  const input = { report, scope, words: '部分范围', exclude: [cases[2]], maxItems: 2 };
  const selected = compileScopes(input);
  assert.deepEqual(selected.cases, [cases[1], cases[3], cases[4]]);
  assert.deepEqual(selected.scopes, [{ words: scope.words, cases: [cases[1], cases[3]] }, { words: scope.words, cases: [cases[4]] }]);
  assert.throws(() => compileScopes({ ...input, exclude: [cases[0]] }), CallFailure);
  assert.throws(() => compileScopes({ ...input, exclude: [cases[3], cases[3]] }), CallFailure);
  assert.throws(() => compileScopes({ ...input, autoid: cases[1] }), CallFailure);
  assert.throws(() => compileScopes({ ...input, maxItems: 0 }), CallFailure);
  assert.throws(() => compileScopes({ ...input, scope: { ...scope, cases: [cases[1], cases[1]] } }), CallFailure);
  assert.throws(() => compileScopes({ ...input, report: { ...report, imprecise_autoids: [{}] } }), CallFailure);
  const duplicated = read([...cases, cases[2]]);
  assert.throws(() => compileScopes({ ...input, report: duplicated }), CallFailure);
  assert.deepEqual(compileScopes({ report: duplicated, words: '全部' }).cases, cases.filter(id => id !== cases[2]));
});

test('overlapping groups never split or reorder intervening cases, even at a batch boundary', () => {
  const cases = ids(8), report = read(cases);
  const input = { report, words: '全部', together: [[cases[2], cases[4]], [cases[5], cases[3]]], maxItems: 4 };
  assert.deepEqual(compileScopes(input).scopes.map(s => s.cases), [cases.slice(0, 2), cases.slice(2, 6), cases.slice(6)]);
  assert.throws(() => compileScopes({ ...input, maxItems: 3 }), CallFailure);
  assert.throws(() => compileScopes({ ...input, exclude: [cases[5]] }), CallFailure);
});

test('only unopened scopes use the original profile rows, preparation and authored actions for their initial budget', () => {
  const cases = ids(100), report = read(cases);
  const groups = compileScopes({ report, words: '全部', maxItems: 12 }).scopes.map(s => s.cases);
  const preparation = [{ object: 'widget-seat', method: 'configure', args: ['widget reset stored'] }, { object: 'widget-seat', method: 'configure', args: ['widget save'] }];
  const bytes = Buffer.from(JSON.stringify({ ...PROFILE_DOC, preparation }));
  const sized = pendingScopes(groups, report, sha256(bytes), bytes);
  assert.deepEqual(sized[0], groups[0]);
  assert.deepEqual(sized.flat(), cases);
  assert.deepEqual(sized.map(part => part.length), [12, 11, 11, 11, 11, 11, 11, 11, 11]);
  const plain = Buffer.from(JSON.stringify(PROFILE_DOC));
  assert.deepEqual(pendingScopes(groups, report, sha256(plain), plain), groups);
  const smaller = compileScopes({ report, words: '全部', maxItems: 3 }).scopes.map(s => s.cases);
  assert.deepEqual(pendingScopes(smaller, report, sha256(bytes), bytes), smaller);
  const action = report.cases[12].atoms.find(atom => atom.kind === 'action')!;
  report.cases[12].atoms.push(action, action, action);
  const varied = pendingScopes(groups, report, sha256(bytes), bytes);
  assert.equal(varied[1].length, 10);
  assert.deepEqual(varied.flat(), cases);
  const together = [cases.slice(20, 24)];
  const linked = pendingScopes(groups, report, sha256(bytes), bytes, together);
  assert.deepEqual(linked[1], cases.slice(12, 20));
  assert.deepEqual(linked[2].slice(0, 4), together[0]);
  assert.deepEqual(linked.flat(), cases);
});

test('an unreadable or unverified profile leaves the initial groups alone and a tentative overrun never drops a case', () => {
  const cases = ids(9), report = read(cases), groups = [cases.slice(0, 3), cases.slice(3, 6), cases.slice(6)];
  const book = PROFILE_DOC.workbook;
  const template = templateDocument(book, 'synthetic', 'a'.repeat(64), 8, 15);
  const bytes = Buffer.from(JSON.stringify({ ...PROFILE_DOC, workbook: { ...book, template } }));
  assert.deepEqual(pendingScopes(groups, report, sha256(bytes), bytes), [groups[0], ...cases.slice(3).map(id => [id])]);
  assert.deepEqual(pendingScopes(groups, report, '0'.repeat(64), bytes), groups);
  for (const damaged of ['{', '{}', '{"schema":"runtime-profile@1","workbook":{}}']) {
    assert.deepEqual(pendingScopes(groups, report, sha256(damaged), Buffer.from(damaged)), groups);
  }
});

test('100 ready plans fit the actual worksheet in order and every resulting workbook reads back', () => {
  const recipe = generationFixture(), { contract, profile } = recipe;
  const cases = ids(100);
  const recipes = cases.map(autoid => ({ ...recipe, fields: { ...recipe.fields, autoid } }));
  const ready = recipes.map(r => ({ autoid: r.fields.autoid, slots: r.slots }));
  const scopes = workbookScopes({ contract, profile, ready });
  assert.deepEqual(scopes.flat(), cases);
  assert.deepEqual(scopes.map(part => part.length), [14, 14, 14, 14, 14, 14, 14, 2]);
  assert.throws(() => generateWorkbookSet(recipes.slice(0, 15)), GenerationError);
  for (const part of scopes) {
    const input = recipes.filter(r => part.includes(r.fields.autoid));
    const checked = readWorkbook(coreModel(generateWorkbookSet(input)), input);
    assert.ok(checked.ok);
    assert.deepEqual(checked.autoids, part);
  }
});

test('preparation and closing rows count once per workbook, explicit waits count per case, and oversized groups stay whole', () => {
  const recipe = generationFixture(), { contract } = recipe, profile = structuredClone(recipe.profile);
  const cases = ids(4), ready = cases.map(autoid => ({ autoid, slots: recipe.slots }));
  // Header at row 6, two fixed rows, two preparation calls and two five-row cases fill the 20-row template.
  profile.workbook.template = templateDocument(profile.workbook, contract.runtimeVersion, contract.pinned.identity, 6, 20);
  profile.preparation = [recipe.slots.steps[0], recipe.slots.steps[0]];
  const input = { contract, profile, ready };
  assert.deepEqual(workbookScopes(input), [cases.slice(0, 2), cases.slice(2)]);
  const pair = cases.slice(0, 2).map(autoid => ({ ...recipe, profile, fields: { ...recipe.fields, autoid } }));
  assert.ok(readWorkbook(coreModel(generateWorkbookSet(pair)), pair).ok);
  assert.throws(() => workbookScopes({ ...input, together: [cases.slice(0, 3)] }), CallFailure);
  assert.deepEqual(workbookScopes({ ...input, maxWaitSeconds: 1 }), cases.map(id => [id]));
  assert.throws(() => workbookScopes({ ...input, maxWaitSeconds: 0 }), CallFailure);
  profile.workbook.template = templateDocument(profile.workbook, contract.runtimeVersion, contract.pinned.identity, 6, 19);
  assert.deepEqual(workbookScopes(input), cases.map(id => [id]));
  assert.throws(() => generateWorkbookSet(pair), GenerationError);
});

test('one oversized plan is a non-dispatchable singleton, with exact row counts and no effect on either neighbour', () => {
  const recipe = generationFixture(), { contract } = recipe, profile = structuredClone(recipe.profile);
  profile.workbook.template = templateDocument(profile.workbook, contract.runtimeVersion, contract.pinned.identity, 6, 18);
  const cases = ids(6), ready = cases.map(autoid => ({ autoid, slots: structuredClone(recipe.slots) }));
  const extraWaits = (index: number, count: number) => ready[index].slots.steps.push(...Array.from({ length: count }, () => structuredClone(recipe.slots.steps[2])));
  extraWaits(1, 6);
  extraWaits(4, 5);
  extraWaits(5, 7);
  const input = { contract, profile, ready };
  const result = assessWorkbookScopes(input);
  assert.deepEqual(result.groups, [[cases[0]], [cases[1]], cases.slice(2, 4), [cases[4]], [cases[5]]]);
  assert.deepEqual(result.groups.flat(), cases);
  assert.deepEqual(result.oversized, [
    { autoid: cases[1], required_rows: 11, available_rows: 10 },
    { autoid: cases[5], required_rows: 12, available_rows: 10 },
  ]);
  const one = (index: number) => ({ ...recipe, profile, slots: ready[index].slots, fields: { ...recipe.fields, autoid: cases[index] } });
  assert.throws(() => generateWorkbookSet([one(1)]), (error: unknown) => error instanceof GenerationError && error.pointer === '/profile/workbook/template');
  assert.ok(readWorkbook(coreModel(generateWorkbookSet([one(4)])), one(4)).ok);
  assert.deepEqual(assessWorkbookScopes({ ...input, ready: [ready[1]] }), { groups: [[cases[1]]], oversized: result.oversized.slice(0, 1) });
  assert.throws(() => workbookScopes(input), CallFailure);
});

test('a group constraint, a missing fact or malformed data cannot be reported as a single oversized plan', () => {
  const recipe = generationFixture(), { contract } = recipe, profile = structuredClone(recipe.profile), [first, second] = ids(2);
  profile.workbook.template = templateDocument(profile.workbook, contract.runtimeVersion, contract.pinned.identity, 6, 18);
  const large = structuredClone(recipe.slots);
  large.steps.push(...Array.from({ length: 6 }, () => structuredClone(recipe.slots.steps[2])));
  const input = { contract, profile, ready: [{ autoid: first, slots: large }, { autoid: second, slots: recipe.slots }] };
  assert.throws(() => assessWorkbookScopes({ ...input, together: [[first, second]] }), CallFailure);
  assert.throws(() => assessWorkbookScopes({ ...input, together: [[first, 'missing']] }), CallFailure);
  assert.throws(() => assessWorkbookScopes({ ...input, maxWaitSeconds: 2 }), CallFailure);
  assert.throws(() => assessWorkbookScopes({ ...input, ready: [input.ready[0], input.ready[0]] }), CallFailure);
  for (const slots of [undefined, {}, { ...large, steps: null }, { ...large, expects: [] },
    { ...large, expects: [{ ...large.expects[0], after: large.steps.length + 1 }] },
    { ...large, bucket: 'different-bed' }]) {
    assert.throws(() => assessWorkbookScopes({ ...input, ready: [input.ready[0], { autoid: second, slots }] }), CallFailure);
  }
  const damaged = structuredClone(profile);
  damaged.workbook.template!.xlsx_base64 = '';
  assert.throws(() => assessWorkbookScopes({ ...input, profile: damaged }), CallFailure);
  delete damaged.workbook.template;
  assert.throws(() => assessWorkbookScopes({ ...input, profile: damaged }), CallFailure);
});
