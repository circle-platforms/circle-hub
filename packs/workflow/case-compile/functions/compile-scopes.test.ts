import assert from 'node:assert/strict';
import { test } from 'node:test';
import WORKFLOW from '../workflow.json' with { type: 'json' };
import { compileScopes, cutScopes, DEFAULT_SCOPE_CASES, readerNeeded, scopeSize, scopeWords } from './compile-scopes.ts';
import { readMindmapCases } from './generated/skills/mindmap-format/case-structure/index.ts';
import { CallFailure } from './text.ts';
import { mindmapSubject, type SyntheticCase } from '../testing/parsed-mindmap.ts';

const ids = (n: number) => Array.from({ length: n }, (_, i) => String(990000000000000000n + BigInt(i)));
const row = (autoid: unknown, i: number, extra: Partial<SyntheticCase> = {}): SyntheticCase => ({ id: String(i + 1), autoid, title: `合成用例 ${i + 1}`, step: '检查状态', expect: '状态正确', ...extra });
/** The report the mindmap-format reader gives for a synthetic mind map of these cases, as the reader gives it. */
function read(autoids: unknown[], extra: (i: number) => Partial<SyntheticCase> = () => ({})) {
  const { model, sha256 } = mindmapSubject(autoids.map((autoid, i) => row(autoid, i, extra(i))));
  return readMindmapCases({ model, sha256 });
}
/** The bounds the Hub puts on the words of a scope: the schema of the scope parameter, read from the pack's workflow.json and not copied here. */
const SCOPE_WORDS = (WORKFLOW.parameters.find((one) => one.name === 'scope')!.schema as { properties: { words: { minLength: number; maxLength: number } } }).properties.words;
/** A refusal is a structured one: the position is a field, the value received is in the fact and the allowed values are the next action, so nothing here depends on the words. */
const refused = (path: string, received?: string) => (error: unknown) => error instanceof CallFailure && error.category === 'invalid_parameters' && error.path === path &&
  (received === undefined || error.fact.includes(received)) && error.next_action.length > 0;

test('a selection is cut in mind-map order, m cases to a scope and the last scope takes the rest', () => {
  const cases = ids(75), report = read(cases);
  assert.deepEqual(compileScopes({ report, maxItems: 24 }).scopes.map((scope) => scope.cases.length), [24, 24, 24, 3]);
  assert.deepEqual(compileScopes({ report, maxItems: 12 }).scopes.map((scope) => scope.cases.length), [12, 12, 12, 12, 12, 12, 3]);
  const cut = compileScopes({ report, maxItems: 12 });
  assert.deepEqual(cut.scopes.flatMap((scope) => scope.cases), cases);
  assert.deepEqual(cut.cases, cases);
  for (const [items, size, lengths] of [[0, 5, []], [1, 5, [1]], [5, 5, [5]], [6, 5, [5, 1]], [10, 5, [5, 5]], [11, 5, [5, 5, 1]], [3, 100, [3]]] as const) {
    assert.deepEqual(cutScopes(ids(items), size).map((slice) => slice.length), lengths);
  }
});

test('without max_items a scope holds the default number of cases, and nothing caps a size above it', () => {
  assert.equal(scopeSize(), DEFAULT_SCOPE_CASES);
  const report = read(ids(75)), size = DEFAULT_SCOPE_CASES + 6;
  assert.deepEqual(compileScopes({ report }).scopes.map((scope) => scope.cases.length), cutScopes(ids(75), DEFAULT_SCOPE_CASES).map((slice) => slice.length));
  assert.deepEqual(compileScopes({ report, maxItems: size }).scopes.map((scope) => scope.cases.length), cutScopes(ids(75), size).map((slice) => slice.length));
  assert.equal(compileScopes({ report, maxItems: 1000 }).scopes.length, 1);
});

test('a size that is not a positive whole number is refused with its position and the value received, and cannot loop', () => {
  const report = read(ids(5));
  for (const maxItems of [0, -3, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2]) {
    assert.throws(() => compileScopes({ report, maxItems }), refused('max_items', String(maxItems)));
    assert.throws(() => cutScopes(ids(5), maxItems), refused('max_items', String(maxItems)));
    assert.throws(() => readerNeeded({ maxItems }), refused('max_items', String(maxItems)));
  }
});

test('the scope file and the exclude list pick cases, and the cases stay in mind-map order whatever the order of the lists', () => {
  const cases = ids(8), report = read(cases), scope = { words: '第二到第七条', cases: cases.slice(1, 7).toReversed() };
  const cut = compileScopes({ report, scope, exclude: [cases[4], cases[3]], maxItems: 2 });
  assert.deepEqual(cut.cases, [cases[1], cases[2], cases[5], cases[6]]);
  assert.deepEqual(cut.scopes, [{ words: scope.words, cases: [cases[1], cases[2]] }, { words: scope.words, cases: [cases[5], cases[6]] }]);
  assert.deepEqual(compileScopes({ report, exclude: [cases[0]] }).cases, cases.slice(1));
});

test('without a scope file each scope says which slice of the selection it is, and the words are the same everywhere they are made', () => {
  const report = read(ids(7)), cut = compileScopes({ report, maxItems: 3 });
  const words = cut.scopes.map((scope) => scope.words);
  assert.equal(new Set(words).size, 3);
  assert.ok(words.every((one) => one.length >= SCOPE_WORDS.minLength && one.length <= SCOPE_WORDS.maxLength));
  assert.deepEqual(words, [{ number: 1, offset: 0, count: 3 }, { number: 2, offset: 3, count: 3 }, { number: 3, offset: 6, count: 1 }].map((at) => scopeWords({ ...at, total: 3 })));
  assert.equal(scopeWords({ words: '我的范围', number: 2, total: 3, offset: 3, count: 3 }), '我的范围');
  assert.equal(compileScopes({ report, scope: { words: '我的范围', cases: ids(7) }, maxItems: 3 }).scopes.every((scope) => scope.words === '我的范围'), true);
});

test('cases that no run can be opened for are left out and counted: a number used twice, no number, and what the reader excluded', () => {
  const [a, b, c, d, e] = ids(5);
  const report = read([a, b, a, undefined, c, d, e], (i) => (i === 4 ? { auto: 'NO' } : {}));
  const cut = compileScopes({ report });
  assert.deepEqual(cut.cases, [b, d, e]);
  assert.deepEqual(cut.skipped, { duplicates: [a], unnumbered: 1 });
  // the Hub would not find a number used twice, so naming it is refused as any case that is not compilable is
  assert.throws(() => compileScopes({ report, scope: { words: '含重复编号', cases: [a, b] } }), refused('scope.cases[0]', a));
  assert.throws(() => compileScopes({ report, scope: { words: '含已排除', cases: [c] } }), refused('scope.cases[0]', c));
  // an excluded row is not a case: it makes no live row a number used twice, and with no number it is not counted as unnumbered
  const twins = compileScopes({ report: read([a, a, undefined, b], (i) => (i === 1 || i === 2 ? { auto: 'NO' } : {})) });
  assert.deepEqual(twins.cases, [a, b]);
  assert.deepEqual(twins.skipped, { duplicates: [], unnumbered: 0 });
});

test('a list that names a case twice, a case that is not there, or every case is refused with the position of the entry', () => {
  const cases = ids(4), report = read(cases);
  const scope = { words: '前三条', cases: cases.slice(0, 3) };
  assert.throws(() => compileScopes({ report, scope: { ...scope, cases: [cases[0], cases[0]] } }), refused('scope.cases[1]', cases[0]));
  assert.throws(() => compileScopes({ report, scope: { ...scope, cases: [cases[0], '1'] } }), refused('scope.cases[1]', '1'));
  assert.throws(() => compileScopes({ report, scope: { ...scope, cases: [] } }), refused('scope.cases'));
  assert.throws(() => compileScopes({ report, scope, exclude: [cases[3]] }), refused('exclude[0]', cases[3]));
  assert.throws(() => compileScopes({ report, scope, exclude: [cases[1], cases[1]] }), refused('exclude[1]', cases[1]));
  assert.throws(() => compileScopes({ report, scope, exclude: scope.cases }), refused('exclude'));
  assert.throws(() => compileScopes({ report: read([undefined, undefined]) }), refused('report.cases'));
  assert.deepEqual(compileScopes({ report, scope, exclude: [] }).cases, scope.cases);
});

test('the source is the digest of the original bytes, the reader normalization included, and a malformed one is refused at the cut', () => {
  const report = read(ids(2)), original = 'a'.repeat(64);
  assert.equal(compileScopes({ report }).source, 'src:' + report.source_sha256);
  const normalized = { ...report, normalization: { before_sha256: original, after_sha256: report.source_sha256, transformations: [] } };
  assert.equal(compileScopes({ report: normalized }).source, 'src:' + original);
  assert.throws(() => compileScopes({ report: { ...normalized, normalization: { before_sha256: 'A'.repeat(64) } } }), refused('report.normalization.before_sha256', 'A'.repeat(64)));
  assert.throws(() => compileScopes({ report: { ...report, source_sha256: 'abc' } }), refused('report.source_sha256', 'abc'));
  assert.throws(() => compileScopes({ report: { ...report, schema: 'other@1' } }), refused('report', 'other@1'));
  assert.throws(() => compileScopes({ report: null }), refused('report'));
  assert.throws(() => compileScopes({ report: { ...report, cases: [{ autoid: 'x' }] } }), refused('report.cases[0]'));
  assert.throws(() => compileScopes({ report: { ...report, cases: [{ autoid: 7, excluded: [] }] } }), refused('report.cases[0].autoid'));
});

test('the reader is needed only when more than one scope can result', () => {
  const cases = ids(DEFAULT_SCOPE_CASES + 1), five = ids(5);
  assert.equal(readerNeeded({}), true);
  assert.equal(readerNeeded({ scope: { words: '全部', cases: cases.slice(0, DEFAULT_SCOPE_CASES) } }), false);
  assert.equal(readerNeeded({ scope: { words: '多一条', cases } }), true);
  assert.equal(readerNeeded({ scope: { words: '五条', cases: five }, maxItems: 5 }), false);
  assert.equal(readerNeeded({ scope: { words: '五条', cases: five }, maxItems: 4 }), true);
});
