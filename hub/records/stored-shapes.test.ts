import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Claim } from '../../contracts/src/claim.ts';
import { canonicalBytes } from './canonical.ts';
import { digestOf, sha256Hex } from './digest.ts';
import { IntegrityError } from './errors.ts';
import { currentProjection, storedProjectionRows } from './stored-shapes.ts';

const judgment = (item: string): Claim => ({
  item, statement: { text: '合成判断', verdict: 'pass' }, qualifier: { epistemic: 'model_judgment', provenance: 'declared', marks: [] },
  grounds: [], warrant: { producer: 'model', id: 'synthetic' }, validity: { status: 'valid', bound: [], premises: [] },
});

test('a projection shares only identical judgment lists and restores the original rows before use', () => {
  const premises = [judgment('one'), judgment('two')];
  const rows = [
    { item: 'one', judgment_premises: premises },
    { item: 'two', judgment_premises: structuredClone(premises) },
    { item: 'reused', judgment_premises: [judgment('other')] },
    { item: 'without' },
  ];
  const prior = { job: 'a'.repeat(64), sha256: 'b'.repeat(64), rows, judgment_premises: premises };
  const report = { ...prior, rows: storedProjectionRows(rows, premises) };
  const bytes = canonicalBytes(report);
  const stored = JSON.parse(new TextDecoder().decode(bytes));
  assert.deepEqual(stored.rows[0].judgment_premises, { $ref: '#/judgment_premises', sha256: digestOf(premises) });
  assert.deepEqual(stored.rows[1].judgment_premises, stored.rows[0].judgment_premises);
  assert.deepEqual(stored.rows.slice(2), rows.slice(2));
  assert.deepEqual(currentProjection(stored, sha256Hex(bytes)), prior);
  assert.deepEqual(canonicalBytes(stored), bytes);
  assert.equal(currentProjection(prior, digestOf(prior)), prior);
});

test('projection references require their own report digest, exact field and validated judgments', () => {
  const premises = [judgment('one')];
  const pointer = { $ref: '#/judgment_premises', sha256: digestOf(premises) };
  const report = { job: 'a'.repeat(64), sha256: 'b'.repeat(64), judgment_premises: premises, rows: [{ item: 'one', judgment_premises: pointer }] };
  assert.throws(() => currentProjection(report, '0'.repeat(64)), IntegrityError);
  for (const altered of [
    { ...report, judgment_premises: [judgment('two')] },
    { ...report, rows: [{ item: 'one', judgment_premises: { ...pointer, $ref: '#/rows/0' } }] },
    { ...report, judgment_premises: [{}], rows: [{ item: 'one', judgment_premises: { ...pointer, sha256: digestOf([{}]) } }] },
  ]) assert.throws(() => currentProjection(altered, digestOf(altered)), IntegrityError);
  const ordinary = { rows: report.rows };
  assert.equal(currentProjection(ordinary, digestOf(ordinary)), ordinary);
});

test('the size of reports grows with their cases and judgments only once', () => {
  const size = (n: number) => {
    const judgments = Array.from({ length: n }, (_, i) => judgment(String(i)));
    const rows = judgments.map(({ item }) => ({ item, judgment_premises: judgments }));
    return canonicalBytes({ rows: storedProjectionRows(rows, judgments), judgment_premises: judgments }).length;
  };
  assert.ok(size(156) < 3 * size(78));
});
