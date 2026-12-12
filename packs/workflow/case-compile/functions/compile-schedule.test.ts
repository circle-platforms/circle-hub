import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeScope, initialSchedule, requestKey, scopePaths, splitScope, validateSchedule, verifyScopeSource } from './compile-schedule.ts';
import { CallFailure } from './text.ts';

const source = 'src:' + 'd'.repeat(64);
const groups = [['12','13'],['14','15'],['16']];
const selection = { source, words: '完整范围', cases: groups.flat(), excluded: ['17'], groups, request: requestKey({ card: '完整范围', subject: source }) };
const open = { selection, subject: source, product: 'widget', booking: 'booking', build: 'A', plan_run: 'p', recompose_run: 'r' };
const paths = { open: 'first.json', state: 'state.json', planDir: 'plan-run', recomposeDir: 'recompose-run' };

test('a scope owns a disjoint ordered range and keeps all delivered ranges when a later one splits', () => {
  const index = initialSchedule(open, selection);
  assert.deepEqual(scopePaths(index, paths), paths);
  Object.assign(index.scopes[0], { delivery: 'delivery-1', sha256: 'a'.repeat(64), plan_run: 'p', recompose_run: 'r' });
  const old = structuredClone(index.scopes[0]);
  const previousOffset = activeScope(index).offset;
  splitScope(index, [['14'], ['15']]);
  validateSchedule(index, open);
  assert.deepEqual(index.scopes[0], old);
  assert.deepEqual(activeScope(index).scope, { words: selection.words, cases: ['14'] });
  assert.ok(activeScope(index).offset > previousOffset + 1);
  assert.equal(scopePaths(index, paths).open, 'compile-scopes/4/open-compile.json');
  assert.deepEqual(index.scopes.flatMap(row => row.cases), selection.cases);
});

test('a changed source, booking, request, missing item, stale completion or out-of-order split is not resumable', () => {
  const index = initialSchedule(open, selection);
  for (const change of [{ booking: 'other' }, { source: 'src:' + 'd'.repeat(63) + '0' }, { request: requestKey({ card: '另一个范围', subject: source }) }, { complete: true }]) {
    assert.throws(() => validateSchedule({ ...index, ...change }, open), CallFailure);
  }
  for (const split of [[['13'], ['12']], [['12'],['12']], [[],['12','13']], [['12'],['13','14']]]) assert.throws(() => splitScope(index, split), CallFailure);
  index.scopes[1]!.delivery = null;
  assert.throws(() => validateSchedule(index, open), CallFailure);
  index.scopes.splice(1, 1);
  assert.throws(() => validateSchedule(index, open), CallFailure);
});

test('both frozen scopes must name the selected source and all its cases in order', () => {
  const opened = { ...open, scope_source: source, scope_cases: selection.cases };
  const p = { run: 'p', sources: [{ slot: 'subject', reference: source }] }, r = { ...p, run: 'r' };
  verifyScopeSource(opened, p, r, selection.cases);
  const moved = [{ slot: 'subject', reference: 'src:' + 'c'.repeat(64) }];
  assert.throws(() => verifyScopeSource(opened, { ...p, sources: moved }, r, selection.cases), CallFailure);
  assert.throws(() => verifyScopeSource(opened, p, { ...r, sources: moved }, selection.cases), CallFailure);
  assert.throws(() => verifyScopeSource(opened, p, r, selection.cases.toReversed()), CallFailure);
});

test('a resumed schedule preserves the original ranges, unique directory slots and the recorded delivery of each range', () => {
  const create = () => initialSchedule(open, structuredClone(selection));
  const swap = create();
  [swap.scopes[0].slot,swap.scopes[1].slot] = [swap.scopes[1].slot,swap.scopes[0].slot];
  const crossing = create();
  crossing.scopes[0].cases.push(crossing.scopes[1].cases.shift()!);
  const reuse = create();
  for (const row of reuse.scopes.slice(0,2)) Object.assign(row,{delivery:'delivery-1',plan_run:'p'+row.slot,recompose_run:'r'+row.slot,sha256:'d'.repeat(64)});
  const oversized = create();
  oversized.scopes[2].slot=Number.MAX_SAFE_INTEGER;
  const unwritten=create();
  Object.assign(unwritten.scopes[0],{delivery:null,unwritten:true,sha256:null,plan_run:'p',recompose_run:'r'});
  for (const invalid of [swap,crossing,reuse,oversized,unwritten]) assert.throws(()=>validateSchedule(invalid,open),CallFailure);
});
