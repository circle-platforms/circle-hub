import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeScope, initialSchedule, includeExclusions, requestKey, scopePaths, splitScope, validateSchedule, verifyScopeSource } from './compile-schedule.ts';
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

test('one measured overflow sizes the remaining unopened ranges without crossing their frozen boundaries', () => {
  const cases = Array.from({ length: 100 }, (_, i) => String(i + 1));
  const groups = Array.from({ length: 9 }, (_, i) => cases.slice(i * 12, i * 12 + 12));
  const root = { ...open, selection: { ...selection, excluded: [], cases, groups } };
  const index = initialSchedule(root, root.selection);
  splitScope(index, [cases.slice(0, 11), cases.slice(11, 12)]);
  assert.deepEqual(index.scopes.map(row => row.cases.length), [11, 1, ...Array(14).fill(6), 4]);
  assert.deepEqual(index.scopes.flatMap(row => row.cases), cases);
  assert.equal(index.scopes.at(-1)!.slot, 8);
  const restored = JSON.parse(JSON.stringify(index)) as typeof index;
  validateSchedule(restored, root);
  assert.deepEqual(activeScope(restored), activeScope(index));
  assert.equal(new Set(index.scopes.map(row => row.slot)).size, index.scopes.length);
  for (const row of index.scopes) assert.ok(groups.some(g => row.cases.every(id => g.includes(id))));
  const tampered = structuredClone(index);
  tampered.scopes[1].cases.push(tampered.scopes[2].cases.shift()!);
  assert.throws(() => validateSchedule(tampered, root), CallFailure);
});

test('only unopened peers receive the measured limit, and a later check can still split a new range', () => {
  const groups = Array.from({ length: 5 }, (_, i) => Array.from({ length: 7 }, (_, j) => String(100 + i * 7 + j)));
  const root = { ...open, selection: { ...selection, cases: groups.flat(), groups } };
  const index = initialSchedule(root, root.selection);
  Object.assign(index.scopes[0], { delivery: 'delivery-1', sha256: 'a'.repeat(64), plan_run: 'p', recompose_run: 'r' });
  index.scopes[2].plan_run = 'opened';
  const before = structuredClone(index.scopes);
  const occupied = new Set(['4', '6']);
  splitScope(index, [groups[1].slice(0, 3), groups[1].slice(3, 6), groups[1].slice(6)], groups.length, occupied);
  validateSchedule(index, root);
  assert.deepEqual(index.scopes.map(row => row.cases.length), [7, 3, 3, 1, 7, 7, 3, 2, 2]);
  assert.deepEqual([index.scopes[0], index.scopes[4], index.scopes[5]], [before[0], before[2], before[3]]);
  assert.equal(index.scopes[1].slot, 6, 'an existing directory is never assigned to a new scope');
  for (const row of index.scopes.filter(row => row.slot >= groups.length)) assert.deepEqual(Object.keys(row).sort(), ['cases', 'slot']);
  const saved = structuredClone(index.scopes.slice(2));
  const current = index.scopes[1].cases;
  splitScope(index, [current.slice(0, 1), current.slice(1)], groups.length, occupied);
  validateSchedule(index, root);
  assert.deepEqual(index.scopes.slice(3), saved);
  assert.deepEqual(index.scopes.flatMap(row => row.cases), root.selection.cases);
});

test('a measured split preserves the already excluded rows without adding them to the ready plans', () => {
  const cases = ['skip-first', 'a', 'b', 'skipped', 'c', 'skip-last'];
  const excluded = new Set(['skip-first', 'skipped', 'skip-last']);
  const groups = [['a', 'b'], ['c']];
  const next = [['skip-first', 'a', 'b', 'skipped'], ['c', 'skip-last']];
  assert.deepEqual(includeExclusions(cases, groups, excluded), next);
  for (const wrong of [[['a', 'skipped'], ['c']], [['a'], ['b']], [['b'], ['a', 'c']]]) {
    assert.throws(() => includeExclusions(cases, wrong, excluded), CallFailure);
  }
  const frozen = { ...selection, groups: [cases, ['later']], cases: [...cases, 'later'] };
  const root = { ...open, selection: frozen };
  const index = initialSchedule(root, frozen);
  const source = { state: 'pipeline.json', sha256: 'b'.repeat(64), plan_run: 'run_' + 'p'.repeat(26), recompose_run: 'run_' + 'r'.repeat(26) };
  splitScope(index, groups, frozen.groups.length, new Set(), { source, excluded });
  validateSchedule(index, root);
  assert.deepEqual(index.scopes.map(row => row.cases), [...next, ['later']]);
  assert.deepEqual(index.scopes.map(row => row.exclusions), [source, source, undefined]);
  assert.equal(index.scopes.some(row => row.plan_run || row.delivery), false);
  const changed = structuredClone(index);
  changed.scopes[0].exclusions!.sha256 = 'not-a-sha';
  assert.throws(() => validateSchedule(changed, root), CallFailure);
  assert.throws(() => includeExclusions(cases, groups, new Set([...excluded, 'other'])), CallFailure);
});
