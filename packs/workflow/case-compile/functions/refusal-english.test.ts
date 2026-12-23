import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listedEnglish, refusalEnglish, shownEnglish } from './refusal-english.ts';

test('an English refusal has the facts in one order, and leaves out those it is not given', () => {
  assert.equal(refusalEnglish({ what: 'the source is unknown', place: '/slots/plan/0/data/x', seen: '"a"', allowed: ['b', 'c'], also: ['It comes from the record'], next: 'write one of the allowed' }),
    'the source is unknown (at /slots/plan/0/data/x; got "a"; allowed: b, c). It comes from the record. Next: write one of the allowed');
  assert.equal(refusalEnglish({ what: 'the source is unknown', next: 'write it' }), 'the source is unknown. Next: write it');
  assert.equal(refusalEnglish({ what: 'the source is unknown', allowed: [], next: 'leave it out' }), 'the source is unknown (allowed: none). Next: leave it out');
});

test('a list that is cut says how many it has, and a value that is not there is nothing', () => {
  const names = Array.from({ length: 13 }, (_, i) => `n${i}`);
  assert.equal(listedEnglish(names), `${names.slice(0, 12).join(', ')}, ... (13 in all)`);
  assert.equal(listedEnglish(names.slice(0, 12)), names.slice(0, 12).join(', '));
  assert.equal(listedEnglish(names, 1), 'n0, ... (13 in all)');
  assert.deepEqual([undefined, null, 'x', { a: 1 }].map(shownEnglish), ['nothing', 'null', '"x"', '{"a":1}']);
});
