import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileScopes } from './compile-capacity.ts';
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
