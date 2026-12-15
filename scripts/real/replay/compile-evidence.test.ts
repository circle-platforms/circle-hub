import assert from 'node:assert/strict';
import test from 'node:test';
import { sha256Hex } from '../../../hub/records/api.ts';
import { compareExecution, matchSourceAtoms, sameSet } from './compile-evidence.ts';

const binding = { job: 'one', request: 'request', workbook: sha256Hex('book'), items: ['one', 'two'] };
const runner = { ok: true, complete: false, request_id: binding.request, xlsx_sha256: binding.workbook, cases: [
  { case_id: 'two', result: null },
  { case_id: 'one', result: 'pass', log: 'line\r\n', sessions: { first: 'first\r\n' } },
]};
const hub = { job: 'one', sha256: binding.workbook, rows: [
  { item: 'one', verdict: 'inconc', evidence: { log: 'src:' + sha256Hex('line\r\n'), sessions: { first: 'src:' + sha256Hex('first\r\n') } } },
  { item: 'two', verdict: 'none' },
]};

test('Preserve the runner and Hub verdicts and the absence of output independently', () => {
  const [one, two] = compareExecution(binding, runner, hub);
  assert.equal(one.runner, 'pass');
  assert.equal(one.hub, 'inconc');
  assert.equal(one.evidence_matches, true);
  assert.equal(two.runner, null);
  assert.equal(two.evidence_matches, false);
  const replaced = structuredClone(runner);
  replaced.cases[1].sessions!.first = 'first\n';
  assert.equal(compareExecution(binding, replaced, hub)[0].evidence_matches, false);
});

test('Crossed rounds, requests and duplicate cases do not bind', () => {
  assert.throws(() => compareExecution(binding, { ...runner, xlsx_sha256: sha256Hex('other') }, hub));
  assert.throws(() => compareExecution(binding, { ...runner, request_id: 'other' }, hub));
  assert.throws(() => compareExecution(binding, runner, { ...hub, job: 'other' }));
  assert.throws(() => compareExecution(binding, runner, { ...hub, rows: [hub.rows[0], hub.rows[0]] }));
  assert.equal(sameSet(['a', 'b'], ['a']), false);
  assert.equal(sameSet(['a', 'a'], ['a', 'a']), false);
});

test('An identical leaf from a different source or span cannot supply an author atom', () => {
  const source = [{ id: 'a', kind: 'intent', text: 'same', reference: 'node1', start: 1, end: 5 }];
  const quote = { id: 'a', kind: 'intent', text: 'same', quote_ref: 'node1', span: [1, 5] };
  assert.ok(matchSourceAtoms(source, [quote]));
  assert.ok(!matchSourceAtoms(source, [{ ...quote, quote_ref: 'node2' }]));
  assert.ok(!matchSourceAtoms(source, [{ ...quote, span: [0, 4] }]));
  assert.ok(!matchSourceAtoms(source, []));
});
