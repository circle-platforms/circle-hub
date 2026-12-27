// A compile whose booking is over goes on under the one of the next launch, where that holds the same devices with the same build (tools/open-compile.ts, roundBooking; tools/pipeline.ts, rebook).
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { GENERATOR } from '../functions/generate.ts';
import { BOOKING, makeWorld, startArgs, type Options } from '../testing/flow-bench.ts';
import { assertStopped, withoutHowFar } from '../testing/screen-lines.ts';

const NEW = 'run_01anotherbookinganother0', THIRD = 'run_01thirdbookingthirdboo00';
type World = Awaited<ReturnType<typeof makeWorld>>;
const readJson = (path: string): any => JSON.parse(readFileSync(path, 'utf8'));
const workbooks = (w: World): string[] => [...w.merges.values()].map((merge) => merge.cases.map((autoid) => String(Number(autoid.slice(-4)) - 1000)).join('') + (merge.booking === BOOKING ? '' : '\''));
const opensOf = (w: World): string[] => w.pipelineCalls.filter((call) => call.includes('/open-compile.ts '));
/** Four cases in two batches, and the bookings that are over: a test adds to them. */
async function world(options: Options = {}) {
  const over = new Set<string>(), w = await makeWorld({ cases: 4, batchSize: 2, cleanupProbe: { device: 'dut0', bed: 'bed-a', command: 'show widget' }, over, ...options });
  return { w, over };
}
/** The launch of a user who has booked the environment again. */
const again = (booking = NEW) => startArgs({ booking });

// Matrix row 588. Until 3.43.2 a round went on under the booking that it was opened with, whatever the launch was given: every start ended where the one before had.
test('a round whose booking is over goes on under the booking of the next launch: what had not run is merged again under it, nobody is sent for a case again, and what had run does not run again', async () => {
  // The booking runs out when the second batch is handed in.
  const { w, over } = await world({ handedIn: () => { if (w.merges.size === 2) over.add(BOOKING); } });
  const stopped = await w.run(startArgs());
  // A workbook that did not reach the devices for want of the booking is not handed in again and again: that does not pass.
  assertStopped(stopped, 'booking_over'); assert.equal(w.resubmits.length, 0);
  assert.match(String(stopped.reason), /停在测试执行，共 4 条用例：用例重组做完 4 条，自动化用例写好 4 条，已经通过 2 条，还有 2 条没有做完。$/);
  const writers = w.started.length, before = readJson('pipeline.json').cases, done = await w.run(again());
  assert.equal(done.status, 'done', String(done.reason ?? ''));
  assert.deepEqual([workbooks(w), w.started.length - writers, w.deviceRuns.n], [['01', '23', "23'"], 0, 2]);
  // The merge that could not go to the devices and the answer to it are kept, and the round has the new booking.
  assert.deepEqual(readdirSync('booking-1').sort(), ['merge-1-b2', 'returns-1-b2']);
  const open = readJson('open-compile.json'), state = readJson('pipeline.json');
  assert.deepEqual([open.booking, open.booking_acquired, open.plan_booking, readJson('compile-checkpoint.json').released_bookings], [NEW, true, BOOKING, [BOOKING]]);
  assert.deepEqual(state.cases.map((c: { stage: string; attempts: unknown; device_rounds?: number }) => [c.stage, c.attempts, c.device_rounds]), before.map((c: { attempts: unknown }) => ['ready', c.attempts, undefined]));
  assert.ok(w.logs.some((line) => line.includes('原来的测试环境预订已经到期或者释放，改用新的预订。')), w.logs.join('\n'));
});

test('a round that is opened after it is opened under the new booking, and does not name the plan run that had the one before', async () => {
  // The first batch fails, and its rework is to be opened when the booking is over.
  const { w, over } = await world({ verdict: (run) => (run === 1 ? 'fail' : 'pass'), handedIn: () => { if (w.merges.size === 2) over.add(BOOKING); } });
  assertStopped(await w.run(startArgs()), 'booking_over');
  assert.equal((await w.run(again())).status, 'done');
  assert.deepEqual(opensOf(w).map((call) => [call.includes(`--booking ${NEW} --booking-acquired yes`), call.includes('--previous-plan')]), [[true, false], ...opensOf(w).slice(1).map(() => [true, true])]);
});

test('a stop for a booking that is over names the test environment that has to be booked again, and says that the compile goes on; so it does with a start that has a new booking of it', async () => {
  const { w, over } = await world({ cases: 2, batchSize: 64, verdict: (run) => (run === 1 ? 'fail' : 'pass'), ran: () => { over.add(BOOKING); } });
  const stopped = await w.run(startArgs());
  assertStopped(stopped, 'booking_over');
  assert.equal(withoutHowFar(stopped), '编译停下了：测试环境的预订已经到期或者释放。请重新预订测试环境 bed-a，然后再启动一次编译，会从停下的地方继续。');
  assert.match(String(stopped.next), /Book the one that reason names and start compile-flow again with booking set to the new booking and booking_acquired true\./);
  // The same booking again ends the same way. With a new one the failed cases are written again.
  assert.equal((await w.run(startArgs())).reason, stopped.reason);
  over.delete(NEW);
  const done = await w.run(again());
  assert.deepEqual([done.status, workbooks(w)], ['done', ['01', "01'"]], String(done.reason ?? ''));
});

test('a new booking of another environment, or of other devices, stops the launch before anything is done and leaves the compile as it was; a booking of the devices it has goes on with it', async () => {
  let other: { bed: string; devices?: string[] } | undefined = { bed: 'bed-a' };
  const { w, over } = await world({ handedIn: () => { if (w.merges.size === 2) over.add(BOOKING); }, booked: (_before, booking) => (booking === NEW && other ? { kind: 'booking_other', english: 'Synthetic: other devices.', ...other } : undefined) });
  assertStopped(await w.run(startArgs()), 'booking_over');
  const files = () => [readFileSync('pipeline.json', 'utf8'), readFileSync('open-compile.json', 'utf8'), readdirSync('.').sort().join()], before = files();
  for (const [facts, said] of [[{ bed: 'bed-a' }, '新的预订是另一套测试环境'], [{ bed: 'bed-a', devices: ['bed-a/dut1'] }, '新的预订里没有这次编译用的设备 bed-a/dut1']] as const) {
    other = { ...facts } as typeof other;
    const stopped = await w.run(again());
    assertStopped(stopped, 'booking_other', 'Synthetic: other devices.');
    assert.equal(withoutHowFar(stopped), `编译停下了：原来的测试环境预订已经到期或者释放，${said}。请重新预订测试环境 bed-a，然后再启动一次编译，会从停下的地方继续。要换一套测试环境，请用一个新的工作目录重新编译。`);
    assert.deepEqual(files(), before);
  }
  assert.equal((await w.run(again(THIRD))).status, 'done');
  assert.deepEqual(workbooks(w), ['01', '23', "23'"]);
});

test('devices that have another build under the new booking stop the launch, and do not set the compile aside; once the build is installed on them the compile goes on, with the install run in its record', async () => {
  // The Hub reads the devices of the booking that is over, and says that they have changed.
  let installed = false;
  const { w, over } = await world({ handedIn: () => { if (w.merges.size === 2) over.add(BOOKING); }, inputs: () => (over.has(BOOKING) && !installed ? { changed: ['devices'] } : undefined), booked: (before, given) => (installed || given === before ? undefined : { kind: 'build_other', build: 'Fixture_Build_A' }) });
  assertStopped(await w.run(startArgs()), 'booking_over');
  assertStopped(await w.run(again()), 'build_other');
  assert.equal(existsSync('previous-compile-1'), false);
  installed = true;
  const INSTALL = 'run_01installrunofthebooking', done = await w.run(startArgs({ booking: NEW, install_run: INSTALL }));
  assert.deepEqual([done.status, workbooks(w), readJson('open-compile.json').install_run], ['done', ['01', '23', "23'"], INSTALL], String(done.reason ?? ''));
  // The next launch is given the same arguments, and it is the same compile.
  assert.equal((await w.run(startArgs({ booking: NEW, install_run: INSTALL }))).status, 'done');
  assert.deepEqual([existsSync('previous-compile-1'), w.deviceRuns.n], [false, 2]);
});

test('where other documents are registered for the devices since, the round takes a plan run of its own under them, as after an update: the plans are taken along', async () => {
  const { w, over } = await world({ handedIn: () => { if (w.merges.size === 2) over.add(BOOKING); }, booked: () => ({ documents: true }), pack: () => GENERATOR });
  assertStopped(await w.run(startArgs()), 'booking_over');
  const writers = w.started.length, done = await w.run(again());
  assert.deepEqual([done.status, w.started.length - writers], ['done', 0], String(done.reason ?? ''));
  assert.deepEqual([opensOf(w)[0]!.includes('--booking ' + NEW), opensOf(w)[0]!.includes('--inventory')], [true, false], opensOf(w)[0]);
  assert.ok(w.logs.some((line) => line.includes('测试环境的规则或配置有了新版本：4 条写好的自动化用例沿用并重新检查')), w.logs.join('\n'));
});

test('where the new booking is over too, or cannot be asked about, the launch stops for that; as long as the booking of the round holds, that is the one the round goes on under', async () => {
  const { w, over } = await world({ handedIn: () => { if (w.merges.size === 2) { over.add(BOOKING); over.add(NEW); } } });
  assertStopped(await w.run(startArgs()), 'booking_over');
  assertStopped(await w.run(again()), 'booking_over');
  over.clear();
  assert.equal((await w.run(again())).status, 'done');
  assert.deepEqual([workbooks(w), readJson('open-compile.json').booking], [['01', '23'], BOOKING]);
});

test('results that are here need no booking: a compile that has them all is delivered, whatever the new booking holds', async () => {
  const { w, over } = await world({ booked: () => ({ kind: 'booking_other', bed: 'bed-a' }), assemble: () => (over.size ? undefined : (over.add(BOOKING), { code: 69, out: '合成：Hub 不可达' })) });
  assert.equal((await w.run(startArgs())).status, 'stopped');
  const done = await w.run(again());
  assert.deepEqual([done.status, workbooks(w)], ['done', ['01', '23']], String(done.reason ?? ''));
});

test('a run of all cases that could not go to the devices goes there under the new booking, and a workbook that was made ready beside another one is merged again', async () => {
  const { w, over } = await world({ whole: (batches) => ({ workbooks: [{ batches, seconds: 1200 }], apart: {} }), handedIn: (cases) => { if (cases.length === 4) over.add(BOOKING); } });
  assertStopped(await w.run(startArgs()), 'booking_over');
  const done = await w.run(again()), state = readJson('pipeline.json');
  assert.deepEqual([done.status, workbooks(w), state.whole.n, state.whole.result], ['done', ['01', '23', '0123', "0123'"], 1, undefined], String(done.reason ?? ''));
  // The second batch had been made ready while the first was on the devices, and the launch ended.
  const next = await world({ handedIn: () => { next.over.add(BOOKING); } });
  assertStopped(await next.w.run(startArgs()), 'booking_over');
  assert.equal((await next.w.run(again())).status, 'done');
  assert.deepEqual(workbooks(next.w), ['01', "01'", "23'"]);
});

test('a launch that has no booking of its own goes on under the one that the round was given last, and a stop settles it', async () => {
  const { w, over } = await world({ verdict: (run) => (run === 1 ? 'fail' : 'pass'), handedIn: () => { if (w.merges.size === 2) over.add(BOOKING); }, ends: (label, start) => !(label === '编写 00' && start === 2 && over.size === 1) });
  assertStopped(await w.run(startArgs()), 'booking_over');
  await w.run(again());
  const { booking: _given, booking_acquired: _own, ...none } = startArgs();
  over.add(THIRD);
  assert.equal((await w.run(none)).status, 'done');
  assert.ok(workbooks(w).slice(2).every((one) => one.endsWith("'")), workbooks(w).join());
});

test('a compile on a build that was installed for it goes on and waits for its own workbook, although nobody can read the devices while that runs', async () => {
  // It runs for longer than the first launch waits.
  const { w } = await world({ slices: (run) => (run === 1 ? 20 : 0), inputs: () => ({ unknown: ['devices'] }) }), args = startArgs({ install_run: 'run_01installrunofthebooking' });
  assertStopped(await w.run(args), 'still_running');
  const done = await w.run(args);
  assert.equal(done.status, 'done', String(done.kind) + ' ' + String(done.detail ?? done.reason));
});
