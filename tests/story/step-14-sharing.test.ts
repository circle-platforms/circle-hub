// Story step 14, "同事要用这套环境": the environment one member built is wanted by a colleague. Written from the owner's target
// page, not from the code, and only through the doors a member, the owner of the environment and the administrator have today
// (support/environments.ts is the one place that knows them). One case per group of tests; every test name starts with its
// case number. The two cases of step 12 that hold an environment sit at the end of this file, beside the force release.
//
//   S14-1  the colleague wants the environment member A built     S14-2  two people want it at the same time
//   S14-3  somebody keeps it, or it was never released            S14-4  the colleague builds one of his own
//   S14-5  the colleague is an ordinary member                    S14-7  a device breaks while he uses it
//   S12-11 a compile runs for a long time                         S12-22 afterwards
//
// S14-6 (somebody leaves) is in step-14-handover.test.ts. The tests of S14-3 (the confirmation of a force release) and S14-4 go
// through the new automation environment MCP component (support/platform-beds.ts is the one place that knows its tools) and open no
// database; the other tests use the doors of the workflow test-bed.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-14-sharing.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { DAY, HOUR, MINUTE, asksTheAdministrator, lacking, openLab, statesHoldingTime, type Lab, type Told } from './support/environments.ts';
import { seenIn, statesHeld, withPlatform, type PlatformScene } from './support/platform-beds.ts';

/** A hang is caught by the test's own timeout: every test here works against a Hub of its own database. */
const SLOW = { timeout: 240_000 } as const;
/** The tests of the automation environment component open no database: a hang is still caught by the test's own timeout. */
const PLATFORM = { timeout: 60_000 } as const;
/** A team of the component: the people who may use what its owner shares with the team. */
const TEAM = 'synthetic-team-net';
const TWO_CLIENTS = { devices: [{ type: 'client', count: 2 }] };

let lab: Lab;
before(async () => {
  lab = await openLab({ start: '2026-11-23T09:00:00.000Z' });
}, SLOW);
after(async () => {
  await lab?.close();
});

/** Member A built "mine" and registered it; the colleague B uses test environments, but not that one ("other" is his). */
async function builtByA(tag: string) {
  const s = lab.scene(tag);
  const [a, b] = [await s.person('a'), await s.person('b')];
  const [mine, other] = await s.declare('mine', 'other');
  await s.allow(a, [mine]);
  await s.allow(b, [other]);
  assert.equal((await s.register(a, mine)).isError, false, 'setup: A registers the environment he built');
  return { s, a, b, mine, other };
}

// ---------------------------------------------------------------------------------------------------------------- S14-1
// Target: a colleague wants the environment member A built. Member A or the administrator shares it with him, or with a whole
// team. After that he books it directly. Before it is shared he can neither see nor book it.
// Today: only the administrator assigns an environment (circle-hub executor assign, to an account or a team); the assignment
// decides which environments the member's page lists and does not stop a member who has the workflow from booking.

test('S14-1 同事要用成员甲搭的环境：分享之前，他搜索看不到这套环境（看得到分配给他的那套）', SLOW, async () => {
  const w = await builtByA('s14-1a');
  const told = await w.s.search(w.b);
  assert.equal(told.isError, false, told.said);
  assert.deepEqual(
    lacking({
      [`看得到分配给他的 ${w.other}`]: told.byBed[w.other] !== undefined,
      [`看不到没有分享给他的 ${w.mine}`]: told.byBed[w.mine] === undefined,
    }),
    [],
    told.said,
  );
});

test('S14-1 同事要用成员甲搭的环境：分享之前，他订不了这套环境，什么也没占下', SLOW, async () => {
  const w = await builtByA('s14-1b');
  const told = await w.s.book(w.b, w.mine);
  assert.equal(told.isError, true, `he cannot book what was not shared with him:\n${told.said}`);
  assert.deepEqual(await w.s.holds(), [], 'nothing is held');
});

test('S14-1 同事要用成员甲搭的环境：分享之前，他的页面（我能做的事）上没有这套环境，有分配给他的那套（今天已有）', SLOW, async () => {
  const w = await builtByA('s14-1c');
  assert.equal(await w.s.pageRow(w.b, w.mine), null, 'not listed before it is shared');
  assert.notEqual(await w.s.pageRow(w.b, w.other), null, 'the one assigned to him is listed');
});

test('S14-1 管理员把这套环境分享给他以后，他直接预订成功，页面上也列出它（今天已有）', SLOW, async () => {
  const w = await builtByA('s14-1d');
  assert.equal(await w.s.pageRow(w.b, w.mine), null, 'setup: not listed before');
  const shared = await w.s.share(w.s.admin, w.mine, { user: w.b });
  assert.equal(shared.code, 0, shared.text);
  assert.ok(shared.text.includes(w.b.user.name), `the answer names whom it was shared with:\n${shared.text}`);
  assert.notEqual(await w.s.pageRow(w.b, w.mine), null, 'listed after it is shared');
  assert.notEqual((await w.s.search(w.b)).byBed[w.mine], undefined, 'and his search shows it');
  const booked = await w.s.book(w.b, w.mine);
  assert.equal(booked.isError, false, booked.said);
});

test('S14-1 管理员把这套环境分享给整个团队以后，团队里的成员各自直接预订成功（今天已有）', SLOW, async () => {
  const w = await builtByA('s14-1e');
  const second = await w.s.person('b2');
  const team = await w.s.team('x', w.b, second);
  const shared = await w.s.share(w.s.admin, w.mine, { team });
  assert.equal(shared.code, 0, shared.text);
  for (const member of [w.b, second]) {
    assert.notEqual(await w.s.pageRow(member, w.mine), null, `listed for ${member.user.name}`);
    const booked = await w.s.book(member, w.mine);
    assert.equal(booked.isError, false, `${member.user.name} books it:\n${booked.said}`);
    assert.equal((await w.s.release(member, booked.booking!)).isError, false, 'and releases it for the next one');
  }
});

test('S14-1 这套环境分享给了一个团队：团队外的同事仍然订不了', SLOW, async () => {
  const w = await builtByA('s14-1f');
  const outside = await w.s.person('d');
  await w.s.allow(outside, [w.other]);
  const team = await w.s.team('x', w.b);
  assert.equal((await w.s.share(w.s.admin, w.mine, { team })).code, 0, 'setup: shared with the team');
  const told = await w.s.book(outside, w.mine);
  assert.equal(told.isError, true, `a colleague outside the team cannot book it:\n${told.said}`);
});

test('S14-1 成员甲（登记人，不是管理员）自己把这套环境分享给同事，同事直接预订成功', SLOW, async () => {
  const w = await builtByA('s14-1g');
  const shared = await w.s.share(w.a, w.mine, { user: w.b });
  assert.equal(shared.code, 0, `the owner of the environment shares it himself:\n${shared.text}`);
  assert.notEqual(await w.s.pageRow(w.b, w.mine), null, 'listed after it is shared');
  const booked = await w.s.book(w.b, w.mine);
  assert.equal(booked.isError, false, booked.said);
});

test('S14-1 成员甲（登记人，不是管理员）把这套环境分享给整个团队，团队里的成员直接预订成功', SLOW, async () => {
  const w = await builtByA('s14-1h');
  const team = await w.s.team('x', w.b);
  const shared = await w.s.share(w.a, w.mine, { team });
  assert.equal(shared.code, 0, `the owner of the environment shares it with the team himself:\n${shared.text}`);
  assert.notEqual(await w.s.pageRow(w.b, w.mine), null, 'listed after it is shared');
  const booked = await w.s.book(w.b, w.mine);
  assert.equal(booked.isError, false, booked.said);
});

test('S14-1 既不是登记人也不是管理员的同事，不能把别人搭的环境再分享出去（今天已有）', SLOW, async () => {
  const w = await builtByA('s14-1i');
  const third = await w.s.person('d');
  await w.s.allow(third, [w.other]);
  await w.s.allow(w.b, [w.mine]); // it was shared with B, who is neither its owner nor the administrator
  const shared = await w.s.share(w.b, w.mine, { user: third });
  assert.notEqual(shared.code, 0, `B shares what is not his:\n${shared.text}`);
  assert.equal(await w.s.pageRow(third, w.mine), null, 'D still does not have it');
});

// ---------------------------------------------------------------------------------------------------------------- S14-2
// Target: two people want it at the same time. First come, first served. The one who comes later sees who holds it and for how
// long. No queue: he waits, or force-releases.
// Today: no queue; the holder's name is shown only to the administrator and the person who registered the environment.

test('S14-2 两个人先后来要同一套环境：先到的先用，后到的被拒绝，回答写明谁占着、占了多久', SLOW, async () => {
  const s = lab.scene('s14-2a');
  const [a, b] = [await s.person('a'), await s.person('b')];
  const [one] = await s.declare('one');
  await s.allow([a, b]);
  const first = await s.book(a, one);
  assert.equal(first.isError, false, first.said);
  lab.clock.advance(DAY + 2 * HOUR + 13 * MINUTE);

  const later = await s.book(b, one);
  assert.equal(later.isError, true, 'the one who comes later is refused');
  assert.deepEqual(
    lacking({
      [`写明占着的是 ${a.user.name}`]: later.said.includes(a.user.name),
      '写明从什么时候起占的': statesHoldingTime(later.said, first.at, lab.clock.now()),
    }),
    [],
    later.said,
  );
});

test('S14-2 两个人同时来要同一套环境：只有一个人订到，另一个被拒绝，回答写明是谁占着', SLOW, async () => {
  const s = lab.scene('s14-2b');
  const [a, b] = [await s.person('a'), await s.person('b')];
  const [one] = await s.declare('one');
  await s.allow([a, b]);
  const [x, y] = await Promise.all([s.book(a, one), s.book(b, one)]);
  assert.equal([x, y].filter((told) => !told.isError).length, 1, `exactly one of them gets it:\n${x.said}\n----\n${y.said}`);
  const [winner, lost] = x.isError ? [b, x] : [a, y];
  assert.deepEqual((await s.holds()).map((row) => row.holder), [winner.user.name], 'the one who got it holds it');
  assert.ok(lost.said.includes(winner.user.name), `the one who lost is told who holds it (${winner.user.name}):\n${lost.said}`);
});

test('S14-2 不排队：后到的被拒绝以后没有留下等待；先到的释放以后，后到的马上订得到', SLOW, async () => {
  const s = lab.scene('s14-2c');
  const [a, b] = [await s.person('a'), await s.person('b')];
  const [one] = await s.declare('one');
  await s.allow([a, b]);
  const first = await s.book(a, one);
  assert.equal(first.isError, false, first.said);
  assert.ok((await s.tasksOf(a)) > 0, 'the task list shows the tasks of a person, so that "none" below means none');
  const tasksBefore = await s.tasksOf(b);
  assert.equal((await s.book(b, one)).isError, true, 'refused');
  assert.equal(await s.tasksOf(b), tasksBefore, 'the refused booking left no task behind (no waiting booking)');
  assert.deepEqual((await s.holds()).map((row) => row.holder), [a.user.name], 'nothing is kept for B');
  assert.equal((await s.release(a, first.booking!)).isError, false);
  const second = await s.book(b, one);
  assert.equal(second.isError, false, `B books it at once:\n${second.said}`);
});

// ---------------------------------------------------------------------------------------------------------------- S14-3
// Target: somebody keeps the environment, or it was never released because of an error. The Hub does not remind anybody and
// does not limit how long it is held. Everybody who may use the environment can force-release it: before the release it says
// who holds it and for how long and asks whether to go on, and releases after he confirms.
// Today: the administrator can release it; nobody is limited in time (on 11-26 one hold was found that had been kept since 11-24).

/** The owner registered the environment; the holder booked it and is gone; C is a colleague who may use it and is neither. */
async function awayHolder(tag: string) {
  const s = lab.scene(tag);
  const [owner, holder, c] = [await s.person('owner'), await s.person('holder'), await s.person('c')];
  const [bed] = await s.declare('bed');
  await s.allow([owner, holder, c]);
  assert.equal((await s.register(owner, bed)).isError, false, 'setup: the owner registers it');
  const held = await s.book(holder, bed);
  assert.equal(held.isError, false, `setup: the holder books it and is gone:\n${held.said}`);
  return { s, owner, holder, c, bed, held };
}
const REASON = '占用的人下班了没有释放，同事要用';

test('S14-3 能用这套环境的普通成员（不是管理员，也不是登记人）可以强制释放别人的占用，释放以后他自己能订', SLOW, async () => {
  const w = await awayHolder('s14-3a');
  const forced = await w.s.forceRelease(w.c, w.bed, REASON);
  assert.equal(forced.isError, false, `an ordinary member who may use the environment force-releases it:\n${forced.said}`);
  assert.deepEqual(await w.s.holds(), [], 'the hold is gone');
  const booked = await w.s.book(w.c, w.bed);
  assert.equal(booked.isError, false, booked.said);
});

test('S14-3 不能用这套环境的人不可以强制释放：没分配到这套环境的成员、没有测试环境工作流的人都被拒绝，占用不变', SLOW, async () => {
  const w = await awayHolder('s14-3b');
  const notAssigned = await w.s.person('d');
  const noWorkflow = await w.s.outsider('x');
  for (const [name, who] of [['没分配到这套环境的成员', notAssigned], ['没有测试环境工作流的人', noWorkflow]] as const) {
    const told = await w.s.forceRelease(who, w.bed, REASON);
    assert.equal(told.isError, true, `${name} is refused:\n${told.said}`);
    assert.deepEqual((await w.s.holds()).map((row) => row.holder), [w.holder.user.name], `the hold stays after ${name}`);
  }
});

test('S14-3 设备上还有没结束的上机验证时，登记人强制释放不会成功，回答说明要等它结束；结束以后才释放得了（现有的保护）', SLOW, async () => {
  const w = await awayHolder('s14-3c');
  const job = await w.s.startUnfinishedJob(w.bed, 'client0', w.holder);
  const refused = await w.s.forceRelease(w.owner, w.bed, REASON);
  assert.equal(refused.isError, true, 'the device verification has not ended');
  assert.deepEqual(
    lacking({ [`写明是哪个上机验证（${job.job}）`]: refused.said.includes(job.job), '写明要等它结束': /结束|完成|终态/.test(refused.said) }),
    [],
    refused.said,
  );
  assert.deepEqual((await w.s.holds()).map((row) => row.holder), [w.holder.user.name], 'the hold stays');

  await job.finish();
  const done = await w.s.forceRelease(w.owner, w.bed, REASON);
  assert.equal(done.isError, false, `after the verification ended:\n${done.said}`);
  assert.deepEqual(await w.s.holds(), []);
});

test('S14-3 设备上还有没结束的上机验证时，能用这套环境的普通成员强制释放也不会成功，回答说明要等它结束', SLOW, async () => {
  const w = await awayHolder('s14-3d');
  const job = await w.s.startUnfinishedJob(w.bed, 'client0', w.holder);
  const refused = await w.s.forceRelease(w.c, w.bed, REASON);
  assert.equal(refused.isError, true, 'the device verification has not ended');
  assert.deepEqual(
    lacking({ [`写明是哪个上机验证（${job.job}）`]: refused.said.includes(job.job), '写明要等它结束': /结束|完成|终态/.test(refused.said) }),
    [],
    refused.said,
  );
  assert.deepEqual((await w.s.holds()).map((row) => row.holder), [w.holder.user.name], 'the hold stays');
});

test('S14-3 设备上还有没结束的上机验证时，管理员用命令强制释放也不会成功；结束以后才释放得了（现有的保护）', SLOW, async () => {
  const w = await awayHolder('s14-3h');
  const job = await w.s.startUnfinishedJob(w.bed, 'client0', w.holder);
  const refused = await w.s.adminRelease(w.bed, 'client0', REASON);
  assert.notEqual(refused.code, 0, `the device verification has not ended:\n${refused.text}`);
  assert.ok(refused.text.includes(job.job), `the answer names the device verification (${job.job}):\n${refused.text}`);
  assert.deepEqual((await w.s.holds()).map((row) => row.holder), [w.holder.user.name], 'the hold stays');

  await job.finish();
  const done = await w.s.adminRelease(w.bed, 'client0', REASON);
  assert.equal(done.code, 0, `after the verification ended:\n${done.text}`);
  assert.deepEqual(await w.s.holds(), []);
});

test('S14-3 强制释放以后，原来占用的人接着用那份预订（问设备、释放），会被拒绝', SLOW, async () => {
  const w = await awayHolder('s14-3e');
  const booking = w.held.booking!;
  assert.equal((await w.s.useBooking(w.holder, booking, 'client0')).isError, false, 'setup: while it is held he can use the booking');
  const forced = await w.s.forceRelease(w.owner, w.bed, REASON);
  assert.equal(forced.isError, false, `setup: the owner force-releases it:\n${forced.said}`);

  const use = await w.s.useBooking(w.holder, booking, 'client0');
  assert.equal(use.isError, true, `he cannot go on with the booking:\n${use.said}`);
  const release = await w.s.release(w.holder, booking);
  assert.equal(release.isError, true, `nor release it as if it were still his:\n${release.said}`);
  assert.deepEqual(await w.s.holds(), [], 'and nothing is held again by his old booking');
});

test('S14-3 管理员用命令也能强制释放，释放以后同事订得到（今天已有）', SLOW, async () => {
  const w = await awayHolder('s14-3f');
  const released = await w.s.adminRelease(w.bed, 'client0', REASON);
  assert.equal(released.code, 0, released.text);
  assert.deepEqual(await w.s.holds(), []);
  const booked = await w.s.book(w.c, w.bed);
  assert.equal(booked.isError, false, booked.said);
});

// The next tests go through the automation environment component (bed/force_release): the call without a confirmation only says whose
// the environment is and for how long it has been held; it is released when the call is made again with the confirmation, which the
// member's Circle gives after it has asked him.

/** A built "bed-held", shared it with the team and holds it; a day and a bit later a colleague of the team and an outsider come. */
async function heldAndAway(platform: PlatformScene) {
  const a = platform.person('a', { teams: [TEAM] });
  const c = platform.person('c', { teams: [TEAM] });
  const x = platform.person('x');
  await platform.provide(a, 'bed-held', {}, [{ team: TEAM }]);
  const held = await platform.desk(a).acquire('bed-held');
  assert.equal(held.isError, false, 'setup: A holds it:\n' + held.said);
  const since = platform.clock.now();
  platform.clock.advance(DAY + 2 * HOUR + 13 * MINUTE);
  return { a, c, x, bed: 'bed-held', since, now: platform.clock.now() };
}

test('S14-3 强制释放前先提示谁在占用、占了多久，问是否继续：第一次调用写明占用的人和占了多久，请他确认', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldAndAway(platform);
    const told = await platform.desk(w.c).forceRelease(w.bed, REASON);
    assert.deepEqual(
      lacking({
        ['写明占着的是 ' + w.a.name]: told.said.includes(w.a.name),
        '写明占了多久，或者从什么时候起占的': statesHeld(told.said, w.since, w.now),
        '问他是否继续（要他确认）': /确认|是否继续/.test(told.said),
      }),
      [],
      told.said,
    );
  });
});

test('S14-3 强制释放前先提示谁在占用、占了多久，问是否继续：他确认之前什么也没释放，占用的人还占着', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldAndAway(platform);
    const colleague = platform.desk(w.c);
    await colleague.forceRelease(w.bed, REASON);
    assert.equal(seenIn(await colleague.list(), w.bed)?.holder, w.a.name, '确认之前，占用的人还占着');
    assert.equal((await colleague.acquire(w.bed)).isError, true, '确认之前，同事订不了');
  });
});

test('S14-3 强制释放前先提示谁在占用、占了多久，问是否继续，确认以后再释放：他确认以后释放得到，环境空了，他自己能订', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldAndAway(platform);
    const colleague = platform.desk(w.c);
    await colleague.forceRelease(w.bed, REASON);
    const released = await colleague.forceRelease(w.bed, REASON, true);
    assert.equal(released.isError, false, '他确认以后释放：\n' + released.said);
    assert.equal(seenIn(await colleague.list(), w.bed)?.holder, null, '释放以后环境空着');
    const booked = await colleague.acquire(w.bed);
    assert.equal(booked.isError, false, booked.said);
  });
});

test('S14-3 能用这套环境的人才能强制释放：没分享给他的成员，确认了也被拒绝，占用不变', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldAndAway(platform);
    const told = await platform.desk(w.x).forceRelease(w.bed, REASON, true);
    assert.equal(told.isError, true, '没分享给他的成员强制释放：\n' + told.said);
    assert.equal(seenIn(await platform.desk(w.a).list(), w.bed)?.holder, w.a.name, '占用不变');
  });
});

test('S14-3 能用这套环境的人才能强制释放：没分享给他的成员，写上有权的人的名字也被拒绝，占用不变', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldAndAway(platform);
    const told = await platform.desk(w.x, { claiming: w.c }).forceRelease(w.bed, REASON, true);
    assert.equal(told.isError, true, '他写上同事 ' + w.c.name + ' 的名字，就把别人占着的环境释放了：\n' + told.said);
    assert.equal(seenIn(await platform.desk(w.a).list(), w.bed)?.holder, w.a.name, '占用不变');
  });
});

test('S14-3 占用没有时间限制：占得再久也不会被自动释放，占用人的调用也没有错误或提醒', SLOW, async () => {
  const w = await awayHolder('s14-3g');
  lab.clock.advance(400 * DAY);
  assert.deepEqual((await w.s.holds()).map((row) => row.holder), [w.holder.user.name], 'still held after 400 days: nothing released it');
  const told = await w.s.search(w.holder);
  assert.equal(told.isError, false, told.said);
  assert.deepEqual(told.codes, [], 'no error, no warning code');
  assert.equal(told.beds.find((view) => view.bed === w.bed)?.said.includes('占用'), true, 'and it is still shown as held');
});

// ---------------------------------------------------------------------------------------------------------------- S14-4
// Target: the colleague wants to build one of his own: the same as steps 09 to 11.
// Today: not possible.
// The next tests go through the automation environment component (bed/register, bed/list, bed/acquire), the same door the first person
// used. Which questions Circle asks him on the way (step 09) and how it explains the build (step 10) are not this component's.

/** A built "bed-a" and shared it with the team; the colleague B, in that team, builds and registers a second environment of his own. */
async function colleagueWithOwnBed(platform: PlatformScene) {
  const a = platform.person('a', { teams: [TEAM] });
  const b = platform.person('b', { teams: [TEAM] });
  const first = await platform.provide(a, 'bed-a', {}, [{ team: TEAM }]);
  const own = await platform.provide(b, 'bed-b', { devices: { dut: 1, client: 1 } });
  return { a, b, first, own, deskA: platform.desk(a), deskB: platform.desk(b) };
}

test('S14-4 同事想自己再搭一套，和第 09 到 11 步一样：他和成员甲一样登记，登记以后这套环境在他名下，列表里是他的', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await colleagueWithOwnBed(platform);
    assert.equal(seenIn(await w.deskB.list(), 'bed-b')?.owner, w.b.name, '他自己搭的环境在他名下');
    assert.equal(seenIn(await w.deskA.list(), 'bed-a')?.owner, w.a.name, '成员甲搭的环境在成员甲名下，是同样的结果');
  });
});

test('S14-4 同事想自己再搭一套，和第 09 到 11 步一样：他搭的环境默认只有他能用，成员甲看不到也订不了，他分享以后才订得到', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await colleagueWithOwnBed(platform);
    assert.equal(seenIn(await w.deskA.list(), 'bed-b'), undefined, '成员甲看不到');
    assert.equal((await w.deskA.acquire('bed-b')).isError, true, '成员甲订不了');
    const shared = await w.deskB.share('bed-b', { user: w.a });
    assert.equal(shared.isError, false, shared.said);
    assert.equal((await w.deskA.acquire('bed-b')).isError, false, '他分享以后成员甲订得到');
  });
});

test('S14-4 同事想自己再搭一套，和第 09 到 11 步一样：搭好以后他像成员甲一样占用自己的环境，用完释放', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await colleagueWithOwnBed(platform);
    const booked = await w.deskB.acquire('bed-b');
    assert.equal(booked.isError, false, booked.said);
    assert.equal(seenIn(await w.deskB.list(), 'bed-b')?.holder, w.b.name, '占用的是他');
    assert.equal((await w.deskB.release('bed-b')).isError, false);
    assert.equal(seenIn(await w.deskB.list(), 'bed-b')?.holder, null, '释放以后环境空着');
  });
});

test('S14-4 同事想自己再搭一套：已经在成员甲名下的环境，他登记不了，成员甲的登记没有变', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await colleagueWithOwnBed(platform);
    const told = await w.deskB.register(platform.inventory('bed-a', { devices: { dut: 1 } }));
    assert.equal(told.isError, true, '成员甲名下的环境，他登记不了：\n' + told.said);
    assert.deepEqual(seenIn(await w.deskA.list(), 'bed-a')?.ips, w.first.devices.map((device) => device.management_ip), '成员甲的登记没有变');
  });
});

test('S14-4 同事想自己再搭一套：他写上成员甲的名字，也登记不了成员甲名下的环境，成员甲的登记没有变', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await colleagueWithOwnBed(platform);
    const told = await platform.desk(w.b, { claiming: w.a }).register(platform.inventory('bed-a', { devices: { dut: 1 } }));
    assert.deepEqual(
      seenIn(await w.deskA.list(), 'bed-a')?.ips,
      w.first.devices.map((device) => device.management_ip),
      '他写上成员甲的名字，就改了成员甲的登记：\n' + told.said,
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------- S14-5
// Target: the colleague is an ordinary member: he cannot load packs and cannot connect business systems; he can use only what
// was assigned to him. The first half is tested in step-03-members.test.ts and step-08-permissions.test.ts.

test('S14-5 同事是普通成员：分配给他的环境他预订得到，别人的占用他不能动', SLOW, async () => {
  const w = await builtByA('s14-5a');
  assert.equal((await w.s.share(w.s.admin, w.mine, { user: w.b })).code, 0, 'setup: shared with him');
  const own = await w.s.book(w.b, w.other);
  assert.equal(own.isError, false, own.said);
  const theirs = await w.s.book(w.a, w.mine);
  assert.equal(theirs.isError, false, `setup: its owner holds the shared environment:\n${theirs.said}`);
  const touch = await w.s.release(w.b, theirs.booking!);
  assert.equal(touch.isError, true, `he cannot release somebody else's booking:\n${touch.said}`);
  assert.deepEqual((await w.s.holds()).map((row) => row.bed).sort(), [w.mine, w.other].sort(), 'both holds are still there');
});

test('S14-5 同事是普通成员：没有分配给他的环境他预订不了，回答以「无权限」开头，写明请管理员分配', SLOW, async () => {
  const w = await builtByA('s14-5b');
  const told = await w.s.book(w.b, w.mine);
  assert.deepEqual(lacking(asksTheAdministrator(told)), [], told.said);
  assert.deepEqual(await w.s.holds(), [], 'nothing is held');
});

// ---------------------------------------------------------------------------------------------------------------- S14-7
// Target: a device breaks while the colleague uses the environment. The answer says which device and that the owner of the
// environment, member A, has to repair it.
// Today: the answer says only that the Hub could not reach the device(s) of an executor (named by its internal number), not which
// device and not whom to ask.

/** A built "lab" with two devices that show a build; the colleague B may use it; client1 stops answering the Hub. */
async function brokenDevice(tag: string) {
  const s = lab.scene(tag);
  const [a, b] = [await s.person('a'), await s.person('b')];
  const [bed] = await s.declare({ name: 'lab', devices: ['client0', 'client1'], builds: { client0: 'Rel_X_1', client1: 'Rel_X_1' } });
  await s.allow([a, b]);
  assert.equal((await s.register(a, bed)).isError, false, 'setup: A registers the environment he built');
  return { s, a, b, bed };
}

test('S14-7 同事用这套环境时设备坏了：回答说明是哪一台设备', SLOW, async () => {
  const w = await brokenDevice('s14-7a');
  w.s.breakDevice('client1');
  const told = await w.s.book(w.b, w.bed, TWO_CLIENTS);
  assert.ok(told.news.includes('client1'), `the answer names the device that does not answer:\n${told.said}`);
});

test('S14-7 同事用这套环境时设备坏了：回答说明要找这套环境的主人成员甲来修', SLOW, async () => {
  const w = await brokenDevice('s14-7b');
  w.s.breakDevice('client1');
  const told = await w.s.book(w.b, w.bed, TWO_CLIENTS);
  assert.ok(told.news.includes(w.a.user.name), `the answer names the owner of the environment (${w.a.user.name}):\n${told.said}`);
});

test('S14-7 同事用这套环境时设备坏了：没看到的设备不报版本，不当作看到过（今天已有）', SLOW, async () => {
  const w = await brokenDevice('s14-7c');
  const healthy = await w.s.book(w.b, w.bed, TWO_CLIENTS);
  assert.equal(healthy.isError, false, healthy.said);
  const seen = (told: Told, device: string): boolean =>
    told.observations.some((observation) => {
      const data = observation.data as { label?: unknown; build?: unknown } | undefined;
      return typeof data?.label === 'string' && data.label.endsWith(`/${device}`) && typeof data.build === 'string';
    });
  assert.equal(seen(healthy, 'client1'), true, 'setup: while it answers, its build is stated');
  assert.equal((await w.s.release(w.b, healthy.booking!)).isError, false);

  w.s.breakDevice('client1');
  const told = await w.s.book(w.b, w.bed, TWO_CLIENTS);
  assert.equal(seen(told, 'client1'), false, `no build is stated for the device that did not answer:\n${told.said}`);
});

// ---------------------------------------------------------------------------------------------------------------- S12-11
// Target: a compile runs for a long time. The hold has no time limit and does not expire in the middle; it is held until the
// compile ends and is released then.
// Today: the same. Others who want it are only refused; they cannot queue.

test('S12-11 编译要跑很久：占用不会中途到期，一年多以后别人还是订不到，占用人还能接着用、最后释放', SLOW, async () => {
  const s = lab.scene('s12-11a');
  const [a, b] = [await s.person('a'), await s.person('b')];
  const [one] = await s.declare('one');
  await s.allow([a, b]);
  const compile = await s.startCompile(a, one);
  assert.equal(compile.isError, false, compile.said);

  lab.clock.advance(430 * DAY);
  assert.equal((await s.book(b, one)).isError, true, 'more than a year later it is still held');
  assert.deepEqual((await s.holds()).map((row) => row.run), [compile.booking], 'the hold is the same compile\'s');
  assert.equal((await s.useBooking(a, compile.booking!, 'client0')).isError, false, 'and its holder can still go on with it');

  assert.equal((await s.finishCompile(a, compile)).isError, false, 'the compile ends and releases it');
  assert.deepEqual(await s.holds(), []);
  assert.equal((await s.book(b, one)).isError, false, 'then the next one books it');
});

test('S12-11 编译要跑很久：租约记录上没有到期时间', SLOW, async () => {
  const s = lab.scene('s12-11b');
  const a = await s.person('a');
  const [one] = await s.declare('one');
  await s.allow(a);
  const compile = await s.startCompile(a, one);
  assert.equal(compile.isError, false, compile.said);
  const [row] = await s.holds();
  assert.ok(row !== undefined && !/\d{4}-\d\d-\d\d/.test(row.until), `the lease has no end moment:\n${row?.raw}`);
});

// ---------------------------------------------------------------------------------------------------------------- S12-22
// Target: afterwards the test environment is released by itself. Today: the same. This is a step of the compile flow's end; the
// existing tests that assert it are listed as covered_by in the report of this file (the delivery tool of case-compile releases
// the booking its compile took, packs/workflow/case-compile/tools/assemble-delivery.test.ts).
