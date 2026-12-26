import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { bookingJson, bookingLines, bookingNext, bookingsToSettle, carryOut, decide, holdAll, inventoryOrDefault, isReleased, recordReleased, releasedBookings, requireInventories, unionReleased, type SettledBooking } from './booking.ts';
import type { Settled } from '../tools/open-compile.ts';
import { CallFailure } from './text.ts';

const A = 'run_01bookingaaaaaaaaaaaaaa01', B = 'run_01bookingbbbbbbbbbbbbbb02', C = 'run_01bookingcccccccccccccc03';
const recorded = (run = A, acquired = true, inventory: unknown = 'doc:doc:own-topology') => ({ run, acquired, inventory });

test('a launch settles the booking the compile ran on and, when it was given another, that one: the record\'s first', () => {
  assert.deepEqual(bookingsToSettle(null, null), []);
  assert.deepEqual(bookingsToSettle(recorded(), null), [{ ...recorded(), role: 'ran_on' }]);
  assert.deepEqual(bookingsToSettle(recorded(), { run: A, acquired: false }), [{ ...recorded(), role: 'ran_on' }], 'its own booking: the record says whether the compile took it');
  assert.deepEqual(bookingsToSettle(null, { run: B, acquired: true }), [{ run: B, acquired: true, inventory: 'doc:doc:bed-topology', role: 'given' }]);
  assert.deepEqual(bookingsToSettle(recorded(), { run: B, acquired: false }), [{ ...recorded(), role: 'ran_on' }, { run: B, acquired: false, inventory: 'doc:doc:bed-topology', role: 'given' }]);
  // The round that the compile is at was given another one by an earlier launch: that one is settled too, whether this launch names it, none or a third, and its record says whether the compile took it.
  assert.deepEqual(bookingsToSettle(recorded(), { run: A, acquired: true }, recorded()), [{ ...recorded(), role: 'ran_on' }]);
  assert.deepEqual([null, { run: B, acquired: false }, { run: C, acquired: true }].map((given) => bookingsToSettle(recorded(), given, recorded(B)).map((one) => [one.run, one.role, one.acquired])),
    [[[A, 'ran_on', true], [B, 'round', true]], [[A, 'ran_on', true], [B, 'given', true]], [[A, 'ran_on', true], [B, 'round', true], [C, 'given', true]]]);
});

test('what is done with a booking: released before comes first, then keeping, then whoever took it', () => {
  const two = bookingsToSettle(recorded(A, true), { run: B, acquired: false });
  const acts = (flags: { keep: boolean; release: boolean }, released: string[] = []) => decide(two, flags, new Set(released)).map((d) => (d.act === 'keep' ? `keep:${d.asked}` : d.act));
  assert.deepEqual(acts({ keep: false, release: false }), ['release', 'keep:false']);
  assert.deepEqual(acts({ keep: false, release: true }), ['release', 'release']);
  assert.deepEqual(acts({ keep: true, release: false }), ['keep:true', 'keep:true']);
  assert.deepEqual(acts({ keep: true, release: false }, [A]), ['already', 'keep:true'], 'released before, keeping it is not true any more');
  assert.deepEqual(acts({ keep: false, release: true }, [A, B]), ['already', 'already']);
  const held = holdAll(decide(two, { keep: false, release: false }, new Set([B])), '设备上仍有没做完的上机验证');
  assert.deepEqual(held.map((d) => d.act), ['hold', 'already'], 'what is released is not held');
  assert.deepEqual(held.map((d) => (d.act === 'hold' ? d.reason : null)), ['设备上仍有没做完的上机验证', null]);
});

test('only a release asks the Hub, with the inventory the record names, or the default one when a record of an older writing names none', async () => {
  const asked: string[] = [];
  const release = async (run: string, inventory: string): Promise<Settled> => { asked.push(`${run} ${inventory}`); return { run, state: 'released' }; };
  const bookings = bookingsToSettle(recorded(A, true, null), { run: B, acquired: true });
  const decisions = [...decide(bookings, { keep: false, release: false }, new Set()), ...decide(bookingsToSettle(recorded(C, false), null), { keep: false, release: false }, new Set())];
  assert.deepEqual((await carryOut(decisions, release, inventoryOrDefault)).map((o) => [o.role, o.settled.state]), [['ran_on', 'released'], ['given', 'released'], ['ran_on', 'kept']]);
  assert.deepEqual(asked, [`${A} doc:doc:bed-topology`, `${B} doc:doc:bed-topology`]);
  // The delivery refuses before it writes anything when a booking it is to release has no inventory to release with; a given booking always has one.
  assert.throws(() => requireInventories(decide(bookingsToSettle(recorded(A, true, null), null), { keep: false, release: false }, new Set())), (error: unknown) => error instanceof CallFailure && error.fact === '开编译记录没有绑定的设备清单');
  requireInventories(decide(bookingsToSettle(recorded(A, true, null), null), { keep: true, release: false }, new Set()));
  requireInventories(decide(bookingsToSettle(recorded(A, false, null), null), { keep: false, release: false }, new Set()));
  requireInventories(decide(bookingsToSettle(null, { run: B, acquired: true }), { keep: false, release: false }, new Set()));
  assert.equal(isReleased({ run: A, state: 'released' }) && isReleased({ run: A, state: 'released_before' }), true);
  assert.equal([{ run: A, state: 'kept', asked: false }, { run: A, state: 'not_released', reason: 'x' }, { run: A, state: 'unknown', reason: 'x' }].some((s) => isReleased(s as Settled)), false);
});

test('the sentences a user reads about the bookings say what became of each, one line apiece, in the same words whoever settles them', () => {
  const one = (settled: Settled) => bookingLines([{ role: 'ran_on', settled }]);
  assert.deepEqual(one({ run: A, state: 'released' }), ['测试环境的预订已释放。']);
  assert.deepEqual(one({ run: A, state: 'released_before' }), ['测试环境的预订之前已经释放。']);
  assert.deepEqual(one({ run: A, state: 'kept', asked: true }), ['测试环境的预订按您的要求保留。']);
  assert.deepEqual(one({ run: A, state: 'kept', asked: false }), ['测试环境的预订还保留着（是您预订的）。不用时可以要求释放。']);
  assert.deepEqual(one({ run: A, state: 'kept', asked: false, reason: '设备上仍有没做完的上机验证' }), ['测试环境的预订还没有释放（设备上仍有没做完的上机验证）。不用时可以要求释放。']);
  assert.deepEqual(one({ run: A, state: 'not_released', reason: '合成：Hub 拒绝释放。' }), ['测试环境的预订没有释放。请再要求释放一次，或请管理员检查。']);
  assert.deepEqual(one({ run: A, state: 'unknown', reason: '合成' }), ['没能确认测试环境的预订有没有释放。请再要求释放一次，或请管理员检查。']);
  assert.deepEqual(bookingLines([]), []);

  const two = (first: Settled, second: Settled): string[] => bookingLines([{ role: 'ran_on', settled: first }, { role: 'given', settled: second }]);
  assert.deepEqual(two({ run: A, state: 'released' }, { run: B, state: 'released' }), ['两份测试环境的预订都已释放。']);
  assert.deepEqual(two({ run: A, state: 'released_before' }, { run: B, state: 'released_before' }), ['两份测试环境的预订之前都已经释放。']);
  assert.deepEqual(two({ run: A, state: 'kept', asked: true }, { run: B, state: 'kept', asked: true }), ['两份测试环境的预订都按您的要求保留。']);
  assert.deepEqual(two({ run: A, state: 'kept', asked: false }, { run: B, state: 'kept', asked: false }), ['两份测试环境的预订都还保留着（是您预订的）。不用时可以要求释放。']);
  assert.deepEqual(two({ run: A, state: 'released' }, { run: B, state: 'kept', asked: false }), ['编译开始时用的测试环境预订已释放。', '这次启动给的测试环境预订还保留着（是您预订的）。不用时可以要求释放。']);
  assert.deepEqual(two({ run: A, state: 'released_before' }, { run: B, state: 'released' }), ['编译开始时用的测试环境预订之前已经释放。', '这次启动给的测试环境预订已释放。']);
  assert.deepEqual(two({ run: A, state: 'not_released', reason: 'x' }, { run: B, state: 'not_released', reason: 'x' }), ['编译开始时用的测试环境预订没有释放。请再要求释放一次，或请管理员检查。', '这次启动给的测试环境预订没有释放。请再要求释放一次，或请管理员检查。'], 'a refusal is never folded into another');
  const three = bookingLines([{ role: 'ran_on', settled: { run: A, state: 'released_before' } }, { role: 'round', settled: { run: B, state: 'released' } }, { role: 'given', settled: { run: C, state: 'released' } }]);
  assert.deepEqual(three, ['编译开始时用的测试环境预订之前已经释放。', '编译现在用的测试环境预订已释放。', '这次启动给的测试环境预订已释放。']);
  for (const line of [...three, ...two({ run: A, state: 'released' }, { run: B, state: 'released_before' }), ...one({ run: A, state: 'unknown', reason: '合成' })]) assert.ok(!line.includes('run_'), line);
});

test('the machine part says what to do next for a booking that is still held or not known, and nothing for one that is released', () => {
  assert.deepEqual([bookingNext({ run: A, state: 'released' }), bookingNext({ run: A, state: 'released_before' }), bookingNext({ run: A, state: 'kept', asked: true }), bookingNext({ run: A, state: 'kept', asked: false, reason: '设备上仍有没做完的上机验证' })], [[], [], [], []]);
  assert.match(bookingNext({ run: A, state: 'kept', asked: false })[0]!, new RegExp(`^The compile did not make the booking ${A} and has not released it`));
  assert.match(bookingNext({ run: A, state: 'not_released', reason: 'x' })[0]!, new RegExp(`^The booking ${A} was not released, for the reason in booking\\.reason`));
  assert.match(bookingNext({ run: A, state: 'unknown', reason: 'x' })[0]!, new RegExp(`^Whether the booking ${A} is released is not known, for the reason in booking\\.reason`));
  assert.deepEqual([bookingJson({ run: A, state: 'released_before' }), bookingJson({ run: A, state: 'kept', asked: true }), bookingJson({ run: A, state: 'not_released', reason: 'x' })], [{ run: A, state: 'released_before' }, { run: A, state: 'kept' }, { run: A, state: 'not_released', reason: 'x' }]);
});

test('the flow state records the bookings released, and only ever adds to them; a state that is not named or has no checkpoint records nothing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'booking-record-')), state = join(dir, 'pipeline.json');
  assert.deepEqual([...await releasedBookings(undefined)], []);
  assert.deepEqual([...await releasedBookings(state)], []);
  await recordReleased(state, []);
  await assert.rejects(readFile(join(dir, 'compile-checkpoint.json'), 'utf8'), { code: 'ENOENT' });
  await recordReleased(state, [A]);
  const first = JSON.parse(await readFile(join(dir, 'compile-checkpoint.json'), 'utf8'));
  assert.deepEqual([first.schema, first.released_bookings, first.idempotency], ['compile-checkpoint@1', [A], {}], 'a checkpoint that can be read as the flow\'s own');
  await writeFile(join(dir, 'compile-checkpoint.json'), JSON.stringify({ ...first, node: 'deliver', verified: 3 }));
  await recordReleased(state, [B, A], { stopped_by_user: true });
  const next = JSON.parse(await readFile(join(dir, 'compile-checkpoint.json'), 'utf8'));
  assert.deepEqual([next.node, next.verified, next.released_bookings, next.stopped_by_user], ['deliver', 3, [A, B], true], 'what was there stays, the released join, each once');
  assert.deepEqual([...await releasedBookings(state)], [A, B]);
  assert.deepEqual(unionReleased([A, 'nope', 7, A], undefined, [B]), [A, B]);
  await writeFile(join(dir, 'compile-checkpoint.json'), 'not json');
  assert.deepEqual([...await releasedBookings(state)], [], 'a checkpoint that cannot be read says nothing');
});
