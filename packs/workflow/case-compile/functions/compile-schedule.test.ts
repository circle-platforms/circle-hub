import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { compileScopes } from './compile-scopes.ts';
import { activeScope, FINAL_DELIVERY, initialSchedule, receiptCases, recordDelivery, recordFinal, SCOPES, scopeDirectory, scopePaths, selectionOf, summarize, validateSchedule, type Final, type Schedule, type Selection } from './compile-schedule.ts';
import { STATUS } from './delivery.ts';
import { CallFailure } from './text.ts';

const ids = (n: number) => Array.from({ length: n }, (_, i) => String(990000000000000000n + BigInt(i)));
const run = (name: string) => 'run_' + name.padEnd(26, '0');
const cases = ids(7), groups = [cases.slice(0, 3), cases.slice(3, 6), cases.slice(6)];
const selection: Selection = { source: 'src:' + 'd'.repeat(64), cases, excluded: [], groups, skipped: { duplicates: [], unnumbered: 0 } };
const open = { subject: 'agile:mindmap:900001', product: 'widget', build: 'A', booking: run('booking'), plan_run: run('plan1') };
const root = { open: 'open-compile.json', state: 'pipeline.json', planDir: 'plan-run', recomposeDir: 'recompose-run' };
const digest = (letter: string) => letter.repeat(64);
const state = (of: string[], stage = 'ready', n = 1) => ({ plan_run: run('plan' + n), recompose_run: run('recompose' + n), cases: of.map((autoid) => ({ autoid, stage })) });
/** A refusal is a structured one: the position is a field and the value received is in the fact, so nothing here depends on the words. */
const refused = (path: string, received?: string) => (error: unknown) => error instanceof CallFailure && error.category === 'invalid_parameters' && error.path === path &&
  (received === undefined || error.fact.includes(received));
/** The scope that is next is delivered the way the flow does it: its own state, a delivery directory in its own folder. */
function finish(index: Schedule): Schedule {
  const { slot, scope } = activeScope(index);
  return recordDelivery(index, state(scope.cases, 'ready', slot + 1), { path: join(scopeDirectory(slot), 'delivery-1'), sha256: digest('abc'[slot] ?? 'f') });
}
const finishAll = (index: Schedule): Schedule => (index.complete ? index : finishAll(finish(index)));

test('a compile opened with a cut is an index of waiting scopes, and the first is at the paths the compile was launched with', () => {
  const index = initialSchedule(open, selection);
  validateSchedule(index);
  assert.deepEqual(index.scopes, groups.map((group, slot) => ({ slot, cases: group })));
  assert.deepEqual([index.subject, index.source, index.product, index.build, index.booking, index.first, index.complete], [open.subject, selection.source, 'widget', 'A', open.booking, open.plan_run, false]);
  const now = activeScope(index);
  assert.deepEqual([now.slot, now.dir, now.number, now.total, now.offset, now.complete], [0, '', 1, 3, 0, false]);
  assert.deepEqual(now.scope.cases, groups[0]);
  assert.deepEqual(scopePaths(index, root), root);
  const named = { open: 'a.json', state: 'b.json', planDir: 'c', recomposeDir: 'd' };
  assert.deepEqual(scopePaths(index, named), named);
  for (const key of ['subject', 'product', 'build', 'booking', 'plan_run']) assert.throws(() => initialSchedule({ ...open, [key]: undefined }, selection), refused(key));
});

test('from the second on a scope has a folder of its own, and a case is keyed by its position in the selection', () => {
  let index = initialSchedule(open, selection);
  const seen: Array<{ dir: string; offset: number; number: number; paths: ReturnType<typeof scopePaths> }> = [];
  while (!index.complete) {
    const now = activeScope(index);
    seen.push({ dir: now.dir, offset: now.offset, number: now.number, paths: scopePaths(index, root) });
    index = finish(index);
  }
  assert.deepEqual(seen.map((one) => [one.number, one.dir, one.offset]), [[1, '', 0], [2, join(SCOPES, '2'), 3], [3, join(SCOPES, '3'), 6]]);
  for (const [slot, one] of seen.entries()) assert.ok(groups[slot].every((id, n) => cases[one.offset + n] === id));
  assert.deepEqual(seen[1].paths, { open: 'compile-scopes/2/open-compile.json', state: 'compile-scopes/2/pipeline.json', planDir: 'compile-scopes/2/plan-run', recomposeDir: 'compile-scopes/2/recompose-run' });
  assert.deepEqual(seen[2].paths, { open: 'compile-scopes/3/open-compile.json', state: 'compile-scopes/3/pipeline.json', planDir: 'compile-scopes/3/plan-run', recomposeDir: 'compile-scopes/3/recompose-run' });
  const last = activeScope(index);
  assert.deepEqual([last.complete, last.number, last.offset, last.scope.cases], [true, 3, 6, groups[2]]);
  assert.equal(scopePaths(index, root).open, 'compile-scopes/3/open-compile.json');
});

test('the words a scope is opened with are the same when the cut makes them and when the index gives them back', () => {
  const report = { schema: 'mindmap-read@1', source_sha256: 'e'.repeat(64), cases: cases.map((autoid) => ({ autoid, excluded: [] })) };
  for (const scope of [undefined, { words: '我的范围', cases }]) {
    const cut = compileScopes({ report, scope, exclude: [cases[1]], maxItems: 3 });
    const frozen = selectionOf(cut, { scope, exclude: [cases[1]] });
    assert.deepEqual([frozen.cases, frozen.excluded, frozen.groups, frozen.source, frozen.words], [cut.cases, [cases[1]], cut.scopes.map((one) => one.cases), cut.source, scope?.words]);
    let index = initialSchedule(open, frozen);
    assert.deepEqual(index.cases, cut.cases);
    for (const expected of cut.scopes) {
      assert.deepEqual(activeScope(index).scope, expected);
      index = finish(index);
    }
    assert.equal(index.complete, true);
  }
});

test('recording a delivery returns a new index, takes the runs from the state and finishes the compile with the last scope', () => {
  const index = initialSchedule(open, selection), before = structuredClone(index);
  const one = finish(index);
  assert.deepEqual(index, before);
  assert.equal(one.complete, false);
  assert.deepEqual(one.scopes[0], { slot: 0, cases: groups[0], plan_run: run('plan1'), recompose_run: run('recompose1'), delivery: 'delivery-1', sha256: digest('a') });
  assert.deepEqual([activeScope(one).number, activeScope(one).dir], [2, 'compile-scopes/2']);
  const done = finishAll(one);
  assert.equal(done.complete, true);
  assert.deepEqual(done.scopes.map((one) => one.delivery), ['delivery-1', 'compile-scopes/2/delivery-1', 'compile-scopes/3/delivery-1']);
  assert.throws(() => finish(done), refused('scopes'));
});

test('a scope whose cases all ended excluded is recorded without a delivery, with a reason for each case', () => {
  const index = initialSchedule(open, selection), excluded = groups[0].map((autoid, n) => ({ autoid, stage: 'excluded', ...(n === 0 ? {} : { excluded: `没有写出计划 ${n}` }) }));
  const next = recordDelivery(index, { ...state(groups[0]), cases: excluded });
  assert.deepEqual([next.scopes[0].delivery, next.scopes[0].sha256, next.scopes[0].unwritten, next.scopes[0].plan_run], [null, null, true, run('plan1')]);
  assert.equal(next.scopes[0].reasons!.length, groups[0].length);
  assert.ok(next.scopes[0].reasons!.every((reason) => reason.length > 0));
  assert.deepEqual(next.scopes[0].reasons!.slice(1), ['没有写出计划 1', '没有写出计划 2']);
  validateSchedule(next);
  assert.equal(activeScope(next).number, 2);
  assert.throws(() => recordDelivery(index, { ...state(groups[0]), cases: excluded.map((one, n) => (n === 1 ? { ...one, stage: 'ready' } : one)) }), refused('--out'));
  assert.throws(() => recordDelivery(index, state(groups[0], 'ready')), refused('--out'));
});

test('a delivery is recorded only for the scope that is next, from its own state, in its own folder', () => {
  const index = initialSchedule(open, selection), second = finish(index);
  const good = { path: 'delivery-1', sha256: digest('a') };
  recordDelivery(index, state(groups[0]), good);
  assert.throws(() => recordDelivery(index, state(groups[1]), good), refused('--state'));
  assert.throws(() => recordDelivery(index, state(groups[0].toReversed()), good), refused('--state'));
  assert.throws(() => recordDelivery(index, state(groups[0].slice(1)), good), refused('--state'));
  // The directory and the digest come in as --out and --result, so a wrong one is refused as that argument, with the value received.
  assert.throws(() => recordDelivery(second, state(groups[1]), { path: 'delivery-1', sha256: digest('b') }), refused('--out', 'delivery-1'));
  assert.throws(() => recordDelivery(index, state(groups[0]), { path: 'compile-scopes/2/delivery-1', sha256: digest('a') }), refused('--out', 'compile-scopes/2/delivery-1'));
  for (const path of [FINAL_DELIVERY, 'delivery-0', 'delivery-01', 'delivery-1/', './delivery-1', '../delivery-1', '/delivery-1', '/work/folder/delivery-1', 'delivery-x', 'deliver-1', '']) {
    assert.throws(() => recordDelivery(index, state(groups[0]), { path, sha256: digest('a') }), refused('--out', path), path);
  }
  for (const sha256 of ['', 'a'.repeat(63), 'A'.repeat(64), 'g'.repeat(64)]) assert.throws(() => recordDelivery(index, state(groups[0]), { path: 'delivery-1', sha256 }), refused('--result', sha256), sha256);
});

test('an index that does not add up is refused where it is read', () => {
  const waiting = initialSchedule(open, selection), delivered = finish(waiting), unwritten = recordDelivery(waiting, { ...state(groups[0]), cases: groups[0].map((autoid) => ({ autoid, stage: 'excluded', excluded: '没有写出计划' })) });
  const mutations: Array<[string, Schedule, (index: Schedule) => void]> = [
    ['schema', waiting, (i) => { i.schema = 'compile-scopes@2' as typeof i.schema; }],
    ['subject', waiting, (i) => { i.subject = ''; }],
    ['words', waiting, (i) => { i.words = 7 as unknown as string; }],
    ['cases', waiting, (i) => { i.cases.push(i.cases[0]); }],
    ['excluded', waiting, (i) => { i.excluded = 'x' as unknown as string[]; }],
    ['skipped', waiting, (i) => { i.skipped = { duplicates: [], unnumbered: 1.5 }; }],
    ['scopes', waiting, (i) => { i.scopes = []; }],
    ['scopes', waiting, (i) => { i.scopes[1].cases.pop(); }],
    ['scopes', waiting, (i) => { i.scopes[2].cases.push(i.cases[0]); }],
    ['scopes[1]', waiting, (i) => { i.scopes[1].slot = 5; }],
    ['scopes[2]', waiting, (i) => { i.scopes[2].cases = []; }],
    ['complete', delivered, (i) => { i.complete = true; }],
    ['complete', waiting, (i) => { i.complete = true; }],
    ['scopes[0]', delivered, (i) => { delete i.scopes[0].plan_run; }],
    ['scopes[0]', delivered, (i) => { i.scopes[0].recompose_run = ''; }],
    ['scopes[0].delivery', delivered, (i) => { i.scopes[0].delivery = 'compile-scopes/2/delivery-1'; }],
    ['scopes[0].delivery', delivered, (i) => { i.scopes[0].sha256 = 'abc'; }],
    ['scopes[0].delivery', delivered, (i) => { i.scopes[0].unwritten = true; }],
    ['scopes[2].delivery', delivered, (i) => { Object.assign(i.scopes[2], { ...i.scopes[0], slot: 2, cases: i.scopes[2].cases, delivery: 'compile-scopes/3/delivery-1' }); }],
    ['scopes[0]', unwritten, (i) => { delete i.scopes[0].reasons; }],
    ['scopes[0]', unwritten, (i) => { i.scopes[0].reasons!.pop(); }],
    ['scopes[0]', unwritten, (i) => { i.scopes[0].reasons![0] = ''; }],
    ['scopes[0]', unwritten, (i) => { delete i.scopes[0].unwritten; }],
    ['final', waiting, (i) => { i.final = { delivery: FINAL_DELIVERY, sha256: digest('a'), answer: {} }; }],
  ];
  for (const [path, from, change] of mutations) {
    const copy = structuredClone(from);
    change(copy);
    assert.throws(() => validateSchedule(copy), refused(path), path);
  }
  for (const index of [waiting, delivered, unwritten, finishAll(waiting)]) validateSchedule(structuredClone(index));
});

test('the delivery over all scopes is recorded once every scope is delivered, and with its directory, digest and answer', () => {
  const done = finishAll(initialSchedule(open, selection)), final: Final = { delivery: FINAL_DELIVERY, sha256: digest('9'), answer: { reply: '完成', totals: { cases: 7 } } };
  const next = recordFinal(done, final);
  assert.deepEqual(next.final, final);
  assert.equal(done.final, undefined);
  validateSchedule(JSON.parse(JSON.stringify(next)));
  assert.throws(() => recordFinal(finish(initialSchedule(open, selection)), final), refused('final'));
  assert.throws(() => recordFinal(done, { ...final, delivery: 'delivery-1' as Final['delivery'] }), refused('final'));
  assert.throws(() => recordFinal(done, { ...final, sha256: 'x' }), refused('final'));
  assert.throws(() => recordFinal(done, { ...final, answer: null as unknown as Record<string, unknown> }), refused('final'));
});

const receipt = (of: string[], statuses: string[] = of.map(() => 'accepted'), extra: Record<string, unknown> = {}) => ({
  schema: 'case-delivery@1', incomplete: false, ...extra,
  cases: of.map((autoid, n) => ({ autoid, title: `合成用例 ${n + 1}`, status: statuses[n], label: '以交付记录里的为准', verdict: 'pass' })),
});

test('a delivery.json counts for a scope only when it is a finished delivery of exactly that scope, in its order', () => {
  const listed = receiptCases(groups[0], receipt(groups[0], ['accepted', 'failed', 'unrun']), 'delivery-1/delivery.json');
  assert.deepEqual(listed.map((one) => [one.autoid, one.status, one.label]), [[groups[0][0], 'accepted', STATUS.accepted], [groups[0][1], 'failed', STATUS.failed], [groups[0][2], 'unrun', STATUS.unrun]]);
  assert.equal(receiptCases(groups[0], { ...receipt(groups[0]), cases: receipt(groups[0]).cases.map(({ title, ...one }) => one) }, 'p')[0].title, null);
  const path = 'delivery-1/delivery.json', wrong = (value: unknown) => assert.throws(() => receiptCases(groups[0], value, path), refused(path));
  wrong(null);
  wrong({ ...receipt(groups[0]), schema: 'case-delivery@2' });
  wrong({ ...receipt(groups[0]), incomplete: true });
  wrong({ ...receipt(groups[0]), incomplete: undefined });
  wrong({ ...receipt(groups[0]), cases: 'none' });
  wrong(receipt(groups[0], ['accepted', 'finished', 'accepted']));
  wrong(receipt(groups[0].slice(1)));
  wrong(receipt(groups[0].toReversed()));
  wrong(receipt([...groups[0], groups[1][0]]));
  wrong({ ...receipt(groups[0]), cases: [...receipt(groups[0]).cases.slice(0, 2), null] });
});

test('the summary counts the cases of the finished scopes, names each case that was not delivered, and says where each delivery is', () => {
  let index = finish(initialSchedule(open, selection));
  index = recordDelivery(index, { ...state(groups[1], 'excluded', 2), cases: groups[1].map((autoid, n) => ({ autoid, stage: 'excluded', excluded: `计划写不出来 ${n}` })) });
  const receipts = new Map([[0, receiptCases(groups[0], receipt(groups[0], ['accepted', 'accepted', 'failed']), 'delivery-1/delivery.json')]]);
  const summary = summarize(index, receipts);
  assert.deepEqual(summary.totals, { cases: 7, accepted: 2, failed: 1, unsettled: 0, unrun: 3 });
  assert.deepEqual(summary.cases.map((one) => [one.autoid, one.status]), [...groups[0].map((id, n) => [id, n < 2 ? 'accepted' : 'failed']), ...groups[1].map((id) => [id, 'unrun'])]);
  for (const one of summary.cases) assert.equal(summary.reply.includes(one.autoid), one.status !== 'accepted', one.autoid);
  assert.equal(summary.reply.includes(cases[6]), false);
  for (const n of [0, 1, 2]) assert.ok(summary.reply.includes(`计划写不出来 ${n}`));
  assert.ok(summary.reply.includes('delivery-1'));
  assert.deepEqual([summary.delivery, summary.files], [SCOPES, ['index.json']]);
  const everything = finishAll(initialSchedule(open, selection)), all = new Map(groups.map((group, slot) => [slot, receiptCases(group, receipt(group), 'p')] as const));
  assert.deepEqual(summarize(everything, all).totals, { cases: 7, accepted: 7, failed: 0, unsettled: 0, unrun: 0 });
  assert.throws(() => summarize(everything, new Map([...all].slice(1))), Error);
});
