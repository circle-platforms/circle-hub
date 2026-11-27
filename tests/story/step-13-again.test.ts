// Story step 13, "再次编译": the member compiles again and the test environment is not as he left it. Written from the owner's
// target page, not from the code, and only through the doors a member and the administrator have today (support/environments.ts
// is the one place that knows them). One case per group of tests; every test name starts with its case number.
//
//   S13-4  the environment he used last time is held by a colleague
//   S13-5  that environment has changed (a device replaced, an address changed)
//   S13-7  he wants to compile two mind maps at the same time
//
// S13-1 to S13-3 and S13-6 (the manual, the model, the knowledge) are not in this file. Effects that only the new automation
// environment MCP component has (its interface is not fixed yet) are test.todo that says what they wait for.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-13-again.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestUser } from '../../hub/server/testing-real.ts';
import { DAY, HOUR, MINUTE, lacking, namesOwnCompile, openLab, statesHoldingTime, type Booked, type Lab, type Scene } from './support/environments.ts';

/** A hang is caught by the test's own timeout: every test here works against a Hub of its own database. */
const SLOW = { timeout: 240_000 } as const;

let lab: Lab;
before(async () => {
  lab = await openLab({ start: '2026-11-24T08:30:00.000Z' });
}, SLOW);
after(async () => {
  await lab?.close();
});

// ---------------------------------------------------------------------------------------------------------------- S13-4
// Target: the environment he used last time is held by a colleague. Same as step 09: the answer says who holds it and for how
// long. No queue: he can wait, or force-release (step 14).
// Today: no queue, and the holder's name is shown only to the administrator and the person who registered the environment.

/** He compiled on "last" some days ago and finished; now a colleague holds it, and he asks again hours later. */
interface Returning {
  s: Scene;
  m: TestUser;
  c: TestUser;
  last: string;
  spare: string;
  heldByC: Booked;
  asked: Date;
}
let returning: Promise<Returning> | null = null;
function returningMember(): Promise<Returning> {
  returning ??= (async () => {
    const s = lab.scene('s13-4');
    const [m, c] = [await s.person('m'), await s.person('c')];
    const [last, spare] = await s.declare('last', 'spare');
    await s.allow([m, c]);
    const before = await s.startCompile(m, last);
    assert.equal(before.isError, false, `setup: his compile of last time:\n${before.said}`);
    assert.equal((await s.finishCompile(m, before)).isError, false, 'setup: and it ended');
    lab.clock.advance(3 * DAY);
    const heldByC = await s.startCompile(c, last);
    assert.equal(heldByC.isError, false, `setup: the colleague's compile on it:\n${heldByC.said}`);
    lab.clock.advance(5 * HOUR + 12 * MINUTE);
    return { s, m, c, last, spare, heldByC, asked: lab.clock.now() };
  })();
  return returning;
}

test('S13-4 上次那套环境被同事占着：搜索写明是谁占着、从什么时候起占的', SLOW, async () => {
  const w = await returningMember();
  const told = await w.s.search(w.m);
  assert.equal(told.isError, false, told.said);
  const seen = told.byBed[w.last] ?? '';
  assert.deepEqual(
    lacking({
      [`写明占着的是 ${w.c.user.name}`]: seen.includes(w.c.user.name),
      '写明从什么时候起占的': statesHoldingTime(seen, w.heldByC.at, w.asked),
    }),
    [],
    told.said,
  );
});

test('S13-4 上次那套环境被同事占着：想再预订它被拒绝，回答写明是谁占着、从什么时候起占的', SLOW, async () => {
  const w = await returningMember();
  const refused = await w.s.startCompile(w.m, w.last);
  assert.equal(refused.isError, true, 'the environment is held, so the compile cannot start on it');
  assert.deepEqual(
    lacking({
      [`写明占着的是 ${w.c.user.name}`]: refused.said.includes(w.c.user.name),
      '写明从什么时候起占的': statesHoldingTime(refused.said, w.heldByC.at, w.asked),
    }),
    [],
    refused.said,
  );
});

test('S13-4 不排队：被拒绝的那次没有留下等待中的预订；同事的编译结束以后他马上订得到', SLOW, async () => {
  const s = lab.scene('s13-4q');
  const [m, c] = [await s.person('m'), await s.person('c')];
  const [last] = await s.declare('last');
  await s.allow([m, c]);
  const colleague = await s.startCompile(c, last);
  assert.equal(colleague.isError, false, colleague.said);

  assert.ok((await s.tasksOf(c)) > 0, 'the task list shows the tasks of a person, so that "none" below means none');
  const tasksBefore = await s.tasksOf(m);
  assert.equal((await s.startCompile(m, last)).isError, true, 'the environment is held');
  assert.deepEqual((await s.holds()).map((row) => row.holder), [c.user.name], 'only the colleague holds it; nothing is kept for him');
  assert.equal(await s.tasksOf(m), tasksBefore, 'the refused start left no task of his behind (no waiting booking)');

  assert.equal((await s.finishCompile(c, colleague)).isError, false, 'the colleague finishes');
  assert.deepEqual(await s.holds(), [], 'nobody holds it after that: it does not fall to him by itself (no queue)');
  const again = await s.startCompile(m, last);
  assert.equal(again.isError, false, `he starts at once:\n${again.said}`);
});

test('S13-4 上次那套环境被同事占着：他不用等，可以先用另一套空闲的环境开始', SLOW, async () => {
  const w = await returningMember();
  const other = await w.s.startCompile(w.m, w.spare);
  assert.equal(other.isError, false, other.said);
  const holds = await w.s.holds();
  assert.ok(holds.some((row) => row.bed === w.spare && row.holder === w.m.user.name), `he holds ${w.spare}:\n${holds.map((row) => row.raw).join('\n')}`);
  assert.ok(holds.some((row) => row.bed === w.last && row.holder === w.c.user.name), 'the colleague still holds the one he used last time');
});

// ---------------------------------------------------------------------------------------------------------------- S13-5
// Target: that environment has changed (a device was replaced, an address was changed). Before the compile starts the Hub
// checks it again. When it does not match, the answer says what changed, and the registration is updated.
// Today: before the device verification the Hub checks the version and the address of the devices and does not go to the device when they
// do not match; it says only which item does not match, and the registration has to be corrected by the administrator.

// Expected: the Hub compares the environment as registered with what the devices show now (the devices, their addresses) before
// the compile starts, and says which device or address no longer matches what is registered.
test.todo('S13-5 那套环境有变化（换了设备，改了地址）：开始前 Hub 重新核对，对不上就说明哪里变了（等自动化环境管理组件的设计定下来）');
// Expected: what changed is written into the registration; the compile goes on against the updated registration and nobody has
// to ask the administrator to correct it.
test.todo('S13-5 那套环境有变化：Hub 同时更新登记，不用管理员去改（等自动化环境管理组件的设计定下来）');

// ---------------------------------------------------------------------------------------------------------------- S13-7
// Target: he wants to compile two mind maps at the same time. One environment runs one compile at a time. No queue: the second
// map uses another environment, or waits until the first has ended.
// Today: the same. The second compile is refused, the answer says the environment is occupied, and it is resubmitted when the first has
// ended. There is no queue.

/** A compile of his own holds "first"; he wants to start a second one. */
interface TwoMaps {
  s: Scene;
  m: TestUser;
  first: string;
  second: string;
  compile: Booked;
}
let twoMaps: Promise<TwoMaps> | null = null;
function twoMapsOfOneMember(): Promise<TwoMaps> {
  twoMaps ??= (async () => {
    const s = lab.scene('s13-7');
    const m = await s.person('m');
    const [first, second] = await s.declare('first', 'second');
    await s.allow(m);
    const compile = await s.startCompile(m, first);
    assert.equal(compile.isError, false, `setup: his first compile:\n${compile.said}`);
    return { s, m, first, second, compile };
  })();
  return twoMaps;
}

test('S13-7 他想同时编两张脑图：同一套环境上开第二张被拒绝，回答说明这套环境正在被他自己的哪一次编译占用', SLOW, async () => {
  const w = await twoMapsOfOneMember();
  const refused = await w.s.startCompile(w.m, w.first);
  assert.equal(refused.isError, true, 'one environment runs one compile at a time');
  assert.deepEqual(lacking(namesOwnCompile(refused, w.compile)), [], refused.said);
});

test('S13-7 他想同时编两张脑图：第二张用另一套空闲的环境可以直接开始，第一张的占用不受影响', SLOW, async () => {
  const w = await twoMapsOfOneMember();
  const other = await w.s.startCompile(w.m, w.second);
  assert.equal(other.isError, false, other.said);
  const holds = await w.s.holds();
  assert.deepEqual(
    holds.map((row) => [row.bed, row.holder, row.run]).sort(),
    [[w.first, w.m.user.name, w.compile.booking], [w.second, w.m.user.name, other.booking]].sort(),
    `both compiles hold their own environment:\n${holds.map((row) => row.raw).join('\n')}`,
  );
});

test('S13-7 他想同时编两张脑图：不排队，被拒绝的第二张没有留下等待；第一张结束以后第二张马上能开始', SLOW, async () => {
  const s = lab.scene('s13-7q');
  const m = await s.person('m');
  const [first] = await s.declare('first');
  await s.allow(m);
  const compile = await s.startCompile(m, first);
  assert.equal(compile.isError, false, compile.said);

  const tasksBefore = await s.tasksOf(m);
  assert.equal((await s.startCompile(m, first)).isError, true, 'the second map is refused');
  assert.deepEqual((await s.holds()).map((row) => row.run), [compile.booking], 'only the first compile holds the environment');
  assert.equal(await s.tasksOf(m), tasksBefore, 'the refused start left no task behind (no waiting booking)');

  assert.equal((await s.finishCompile(m, compile)).isError, false, 'the first compile ends');
  assert.deepEqual(await s.holds(), [], 'the environment is free, not given to the second map by itself (no queue)');
  const second = await s.startCompile(m, first);
  assert.equal(second.isError, false, `the second map starts at once:\n${second.said}`);
});
