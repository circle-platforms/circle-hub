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
import { labelOf } from '../../contracts/generated/vocabulary.ts';
import { DAY, HOUR, MINUTE, asksTheAdministrator, lacking, openLab, statesHoldingTime, statesMoment, type Lab, type Told } from './support/environments.ts';
import { NOT_HIS, attemptToTake, hostedMember, inventoryOf, leaseOwnersOf, makeTeam, openHosted, provideHosted, stepsOf, type HostedMember, type NotHis, type Takeover } from './support/hosted-component.ts';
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

// ---------------------------------------------------------------------------------------------------------------- S14, through the Hub's own component
// The tests above reach sharing, booking and forcing a release through the test-bed workflow, and where they say so through a component
// that the test starts itself. The tests below reach the automation environment component the way a member's Circle does once it is
// connected to an installed Hub (support/hosted-component.ts): the Hub of this file is assembled the way circle-hub serve assembles it,
// the component runs in its process, and every member calls it with his own Hub token. The test-bed workflow of the same Hub books the
// same devices, so what one door does is seen at the other.

let hostedSeq = 0;
/** Members of the file's Hub, new for each test: the names of a Hub are its own. */
async function people<K extends string>(...labels: K[]): Promise<Record<K, HostedMember>> {
  const tag = ++hostedSeq;
  const out = {} as Record<K, HostedMember>;
  for (const label of labels) out[label] = hostedMember(await lab.world.person('synthetic-s14-' + label + '-' + tag));
  return out;
}
const bedName = (label: string): string => 's14-' + hostedSeq + '-' + label;

// S14-1, sharing. The goal: the owner of the environment or an administrator shares it with a colleague, or with the whole team;
// afterwards he books it directly. A member knows a colleague by his name and a team by its name: the circle-hub commands of the
// administrator take names, and the command line never prints an account number or a team number.

/** Member A built an environment and shared it with nobody; B is a colleague, D another member of the Hub. */
async function builtAndNotShared(label: string) {
  const { a, b, d } = await people('a', 'b', 'd');
  const bed = bedName(label);
  const mine = await openHosted(lab.world.hub, a);
  await provideHosted(mine, bed, {});
  return { a, b, d, bed, mine, his: await openHosted(lab.world.hub, b), other: await openHosted(lab.world.hub, d) };
}

test('S14-1 对照（经 Hub 自带的组件）：成员甲（环境的主人，不是管理员）把环境分享给同事，按账号编号分享，同事的列表里就有这套环境，直接订得到，别的成员仍然看不到', SLOW, async () => {
  const w = await builtAndNotShared('share-by-number');
  assert.equal(seenIn(await w.his.list(), w.bed), undefined, 'setup: 分享之前同事看不到');
  const told = await w.mine.share(w.bed, 'user', w.b.id);
  assert.equal(told.isError, false, told.said);
  assert.notEqual(seenIn(await w.his.list(), w.bed), undefined, '分享以后同事的列表里有这套环境');
  const booked = await w.his.acquire(w.bed);
  assert.equal(booked.isError, false, booked.said);
  assert.equal(seenIn(await w.other.list(), w.bed), undefined, '别的成员仍然看不到');
});

test('S14-1 成员甲（环境的主人，不是管理员）把环境分享给同事：他只知道同事的名字，按名字分享（经组件），同事的列表里就有这套环境，直接订得到', SLOW, async () => {
  const w = await builtAndNotShared('share-by-name');
  assert.equal(seenIn(await w.his.list(), w.bed), undefined, 'setup: 分享之前同事看不到');
  const told = await w.mine.share(w.bed, 'user', w.b.name);
  const listed = await w.his.list();
  const booked = await w.his.acquire(w.bed);
  if (!booked.isError) await w.his.release(w.bed);
  // The control: the same environment, the same colleague, shared by his account number: he sees it and books it.
  assert.equal((await w.mine.share(w.bed, 'user', w.b.id)).isError, false, 'setup: 对照：按账号编号分享');
  assert.equal((await w.his.acquire(w.bed)).isError, false, 'setup: 对照：按账号编号分享以后，同事订得到，环境和同事都没有问题');
  assert.deepEqual(
    lacking({
      '分享没有被拒绝': !told.isError,
      ['同事的列表里有这套环境 ' + w.bed]: seenIn(listed, w.bed) !== undefined,
      '同事直接订得到': !booked.isError,
    }),
    [],
    '成员甲写同事的名字 ' + w.b.name + ' 去分享，回答：' + told.said + '\n同事的列表：' + listed.said + '\n同事去订：' + booked.said,
  );
});

test('S14-1 管理员把环境分享给同事：他只知道同事的名字，按名字分享（经组件），同事的列表里就有这套环境，直接订得到', SLOW, async () => {
  const w = await builtAndNotShared('admin-share-by-name');
  const admin = await openHosted(lab.world.hub, hostedMember(lab.admin));
  const told = await admin.share(w.bed, 'user', w.b.name);
  const listed = await w.his.list();
  const booked = await w.his.acquire(w.bed);
  if (!booked.isError) await w.his.release(w.bed);
  assert.equal((await admin.share(w.bed, 'user', w.b.id)).isError, false, 'setup: 对照：管理员按账号编号分享');
  assert.equal((await w.his.acquire(w.bed)).isError, false, 'setup: 对照：按账号编号分享以后，同事订得到，环境和同事都没有问题');
  assert.deepEqual(
    lacking({
      '分享没有被拒绝': !told.isError,
      ['同事的列表里有这套环境 ' + w.bed]: seenIn(listed, w.bed) !== undefined,
      '同事直接订得到': !booked.isError,
    }),
    [],
    '管理员写同事的名字 ' + w.b.name + ' 去分享，回答：' + told.said + '\n同事的列表：' + listed.said + '\n同事去订：' + booked.said,
  );
});

test('S14-1 成员甲把环境分享给整个团队：他只知道团队的名字，按名字分享（经组件），团队里的同事看得到、订得到，不在团队里的成员看不到', SLOW, async () => {
  const w = await builtAndNotShared('share-to-team');
  const team = 'synthetic-s14-team-' + hostedSeq;
  assert.deepEqual(await makeTeam(lab.world, lab.admin, team, w.b), [w.b.name], 'setup: 管理员建的团队里只有这位同事，没有成员甲和另一个成员');
  assert.equal(seenIn(await w.his.list(), w.bed), undefined, 'setup: 分享之前团队里的同事看不到');
  const told = await w.mine.share(w.bed, 'team', team);
  const listed = await w.his.list();
  const booked = await w.his.acquire(w.bed);
  if (!booked.isError) await w.his.release(w.bed);
  const outsideSees = seenIn(await w.other.list(), w.bed) !== undefined;
  // The control: the colleague is in the team and the environment can be booked by him once it is shared with him.
  assert.equal((await w.mine.share(w.bed, 'user', w.b.id)).isError, false, 'setup: 对照：按账号编号分享给团队里的这位同事');
  assert.equal((await w.his.acquire(w.bed)).isError, false, 'setup: 对照：按账号编号分享以后，同事订得到，环境和同事都没有问题');
  assert.deepEqual(
    lacking({
      '分享没有被拒绝': !told.isError,
      ['团队里的同事的列表里有这套环境 ' + w.bed]: seenIn(listed, w.bed) !== undefined,
      '团队里的同事直接订得到': !booked.isError,
      '不在团队里的成员仍然看不到': !outsideSees,
    }),
    [],
    '成员甲写团队的名字 ' + team + ' 去分享，回答：' + told.said + '\n团队里的同事的列表：' + listed.said + '\n同事去订：' + booked.said,
  );
});

test('S14-1 既不是主人也不是管理员的同事，不能把别人搭的环境再分享出去（经组件）：分享被拒绝，第三个人仍然看不到', SLOW, async () => {
  const w = await builtAndNotShared('not-the-owner');
  assert.equal((await w.mine.share(w.bed, 'user', w.b.id)).isError, false, 'setup: 成员甲把环境分享给了同事 B');
  assert.equal((await w.his.acquire(w.bed)).isError, false, 'setup: B 订得到');
  assert.equal((await w.his.release(w.bed)).isError, false, 'setup: B 释放');
  const told = await w.his.share(w.bed, 'user', w.d.id);
  assert.equal(told.isError, true, 'B 不是主人也不是管理员，不能再分享给 D：\n' + told.said);
  assert.equal(seenIn(await w.other.list(), w.bed), undefined, 'D 仍然看不到');
});

// S14-2, two people want the environment at the same time. The goal: first come, first served; the one who comes later sees who holds
// it and for how long; no queue, he waits or forces the release (S14-3). Everybody who may use the environment sees it, not only its
// owner and the administrator.

/** A built "bed" and shared it with B and C; B books it; a day and a bit later C, the colleague who comes later, looks. */
async function heldByB(label: string) {
  const { a, b, c } = await people('a', 'b', 'c');
  const bed = bedName(label);
  const mine = await openHosted(lab.world.hub, a);
  await provideHosted(mine, bed, {}, [{ kind: 'user', id: b.id }, { kind: 'user', id: c.id }]);
  const holder = await openHosted(lab.world.hub, b);
  const later = await openHosted(lab.world.hub, c);
  const since = lab.clock.now();
  const held = await holder.acquire(bed);
  assert.equal(held.isError, false, 'setup: B books it:\n' + held.said);
  lab.clock.advance(DAY + 2 * HOUR + 13 * MINUTE);
  return { a, b, c, bed, mine, holder, later, since, now: lab.clock.now() };
}

test('S14-2 两个人先后来要同一套环境（经组件）：先到的先用，后到的被拒绝，回答写明谁占着、占了多久', SLOW, async () => {
  const w = await heldByB('first-come');
  const refused = await w.later.acquire(w.bed);
  assert.equal(refused.isError, true, '后到的被拒绝：\n' + refused.said);
  assert.deepEqual(
    lacking({
      ['写明占着的是 ' + w.b.name]: refused.said.includes(w.b.name),
      '写明占了多久，或者从什么时候起占的': statesHeld(refused.said, w.since, w.now),
    }),
    [],
    refused.said,
  );
});

test('S14-2 同事（能用这套环境，不是主人也不是管理员）问这套环境现在怎么样（经组件）：被占着的，列出和对照的回答都写明谁占着、从什么时候起、占了多久', SLOW, async () => {
  const w = await heldByB('what-he-sees');
  for (const [how, told] of [['列出', await w.later.list()], ['对照', await w.later.match()]] as const) {
    const view = seenIn(told, w.bed);
    assert.deepEqual(
      lacking({
        ['写明占着的是 ' + w.b.name]: view?.holder === w.b.name,
        '写明是从什么时候起占的': statesMoment(view?.said ?? '', w.since),
        '写明占了多久': view?.heldFor === Math.floor((w.now.getTime() - w.since.getTime()) / 1000),
      }),
      [],
      how + '：' + told.said,
    );
  }
});

test('S14-2 不排队（经组件）：后到的被拒绝以后，环境上没有留下等待的人，占用的人没有变；占用人释放以后环境是空的，不会自己落到后到的人名下，他再订就成', SLOW, async () => {
  const w = await heldByB('no-queue');
  assert.equal((await w.later.acquire(w.bed)).isError, true, '后到的被拒绝');
  assert.equal(seenIn(await w.mine.list(), w.bed)?.holder, w.b.name, '占用的人没有变');
  assert.equal((await w.holder.release(w.bed)).isError, false, 'B 释放');
  assert.equal(seenIn(await w.mine.list(), w.bed)?.holder, null, '释放以后环境是空的，没有自己落到后到的人名下');
  const second = await w.later.acquire(w.bed);
  assert.equal(second.isError, false, '后到的这时再订，马上订得到：\n' + second.said);
});

test('S14-2 两个人同时来要同一套环境（经组件）：只有一个人订到，另一个被拒绝，回答写明是谁占着', SLOW, async () => {
  const { a, b, c } = await people('a', 'b', 'c');
  const bed = bedName('same-time');
  await provideHosted(await openHosted(lab.world.hub, a), bed, {}, [{ kind: 'user', id: b.id }, { kind: 'user', id: c.id }]);
  const [first, second] = [await openHosted(lab.world.hub, b), await openHosted(lab.world.hub, c)];
  const [x, y] = await Promise.all([first.acquire(bed), second.acquire(bed)]);
  assert.equal([x, y].filter((told) => !told.isError).length, 1, '正好一个人订到：\n' + x.said + '\n----\n' + y.said);
  const [winner, lost] = x.isError ? [c, x] : [b, y];
  assert.equal(seenIn(await first.list(), bed)?.holder, winner.name, '订到的人占着它');
  assert.ok(lost.said.includes(winner.name), '没订到的人被告知是谁占着（' + winner.name + '）：\n' + lost.said);
});

// S14-3, somebody keeps the environment. The goal: nobody reminds anybody and the time is not limited; everybody who may use the
// environment can force the release; before it, the answer says who holds it and for how long and asks whether to go on, and the
// environment is released after he confirms.

test('S14-3 被分享的同事（不是主人，不是管理员）强制释放别人的占用（经组件）：第一次调用写明谁占着、占了多久，请他确认，什么也没释放；他确认以后才释放，释放以后他自己订得到', SLOW, async () => {
  const w = await heldByB('force-by-colleague');
  const first = await w.later.forceRelease(w.bed, '占用的人下班了没有释放，同事要用');
  assert.deepEqual(
    lacking({
      ['写明占着的是 ' + w.b.name]: first.said.includes(w.b.name),
      '写明占了多久，或者从什么时候起占的': statesHeld(first.said, w.since, w.now),
      '请他确认': /确认|是否继续/.test(first.said),
    }),
    [],
    first.said,
  );
  assert.equal(seenIn(await w.mine.list(), w.bed)?.holder, w.b.name, '他确认之前，占用的人还占着');
  const done = await w.later.forceRelease(w.bed, '占用的人下班了没有释放，同事要用', true);
  assert.equal(done.isError, false, '他确认以后释放：\n' + done.said);
  assert.equal(seenIn(await w.mine.list(), w.bed)?.holder, null, '释放以后环境空着');
  assert.equal((await w.later.acquire(w.bed)).isError, false, '释放以后他自己订得到');
});

test('S14-3 第一次调用就带着确认（谁占着、占了多久还没给他看过）：不释放，回答先写明谁占着、占了多久，占用的人还占着（经组件）', SLOW, async () => {
  const control = await heldByB('force-skips-the-prompt-control');
  assert.equal((await control.later.forceRelease(control.bed, '占用的人下班了没有释放，同事要用')).isError, true, 'setup: 对照：不带确认，第一次调用只提示，不释放');
  assert.equal((await control.later.forceRelease(control.bed, '占用的人下班了没有释放，同事要用', true)).isError, false, 'setup: 对照：给他看过以后，带确认的调用释放得到');
  const w = await heldByB('force-skips-the-prompt');
  const told = await w.later.forceRelease(w.bed, '占用的人下班了没有释放，同事要用', true);
  assert.deepEqual(
    lacking({
      ['占用的人 ' + w.b.name + ' 还占着，没有释放']: seenIn(await w.mine.list(), w.bed)?.holder === w.b.name,
      ['回答写明占着的是 ' + w.b.name]: told.said.includes(w.b.name),
      '回答写明占了多久，或者从什么时候起占的': statesHeld(told.said, w.since, w.now),
    }),
    [],
    '没有先给他看谁占着，调用里就写上了确认：' + told.said,
  );
});

test('S14-3 管理员也可以强制释放（经组件）：同样先提示谁占着、占了多久，他确认以后才释放', SLOW, async () => {
  const w = await heldByB('force-by-admin');
  const admin = await openHosted(lab.world.hub, hostedMember(lab.admin));
  const first = await admin.forceRelease(w.bed, '占用的人下班了没有释放');
  assert.deepEqual(
    lacking({ ['写明占着的是 ' + w.b.name]: first.said.includes(w.b.name), '写明占了多久，或者从什么时候起占的': statesHeld(first.said, w.since, w.now), '请他确认': /确认|是否继续/.test(first.said) }),
    [],
    first.said,
  );
  assert.equal(seenIn(await w.mine.list(), w.bed)?.holder, w.b.name, '他确认之前，占用的人还占着');
  const done = await admin.forceRelease(w.bed, '占用的人下班了没有释放', true);
  assert.equal(done.isError, false, '他确认以后释放：\n' + done.said);
  assert.equal(seenIn(await w.mine.list(), w.bed)?.holder, null, '释放以后环境空着');
});

test('S14-3 环境的主人（不是占用的人）也可以强制释放（经组件）：同样先提示谁占着、占了多久，他确认以后才释放', SLOW, async () => {
  const w = await heldByB('force-by-owner');
  const first = await w.mine.forceRelease(w.bed, '占用的人下班了没有释放');
  assert.deepEqual(
    lacking({ ['写明占着的是 ' + w.b.name]: first.said.includes(w.b.name), '写明占了多久，或者从什么时候起占的': statesHeld(first.said, w.since, w.now), '请他确认': /确认|是否继续/.test(first.said) }),
    [],
    first.said,
  );
  assert.equal(seenIn(await w.mine.list(), w.bed)?.holder, w.b.name, '他确认之前，占用的人还占着');
  const done = await w.mine.forceRelease(w.bed, '占用的人下班了没有释放', true);
  assert.equal(done.isError, false, '他确认以后释放：\n' + done.said);
  assert.equal(seenIn(await w.mine.list(), w.bed)?.holder, null, '释放以后环境空着');
});

test('S14-3 不能用这套环境的成员不可以强制释放（经组件）：确认了也被拒绝，写上有权的人的名字也被拒绝，占用不变', SLOW, async () => {
  const w = await heldByB('force-by-outsider');
  const { x } = await people('x');
  const plain = await (await openHosted(lab.world.hub, x)).forceRelease(w.bed, '占着不放，我要用', true);
  assert.equal(plain.isError, true, '没分享给他的成员强制释放：\n' + plain.said);
  const named = await (await openHosted(lab.world.hub, x, { claiming: w.c })).forceRelease(w.bed, '占着不放，我要用', true);
  assert.equal(named.isError, true, '他写上同事 ' + w.c.name + ' 的名字，就把别人占着的环境释放了：\n' + named.said);
  assert.equal(seenIn(await w.mine.list(), w.bed)?.holder, w.b.name, '占用不变');
});

test('S14-3 占用没有时间限制（经组件）：占得再久也不会被自动释放，占用人的列表也没有错误或提醒，后到的人看到的占用时间一直往下算，还是订不了', SLOW, async () => {
  const w = await heldByB('no-time-limit');
  lab.clock.advance(400 * DAY);
  const listed = await w.holder.list();
  const view = seenIn(listed, w.bed);
  // The holder is told of his own booking, 400 days on, what he was told on the first day: the state, that it is his own, and since when (the
  // local time to the minute). Every line of the list has that shape and no more: no length of time held, no warning, no request to give it back.
  const two = (value: number): string => String(value).padStart(2, '0');
  const since = `${w.since.getFullYear()}-${two(w.since.getMonth() + 1)}-${two(w.since.getDate())} ${two(w.since.getHours())}:${two(w.since.getMinutes())}`;
  const plain = new RegExp(`^[^：]+：(?:${labelOf('environment_state', 'available')}，现在没有人占用|${labelOf('environment_state', 'in_use')}，(?:是当前账户自己预订的|由 .+ 占用)，自 \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2} 起)$`);
  const lines = listed.text.split('\n');
  assert.deepEqual(
    lacking({
      '占用的人没有错误或提醒': !listed.isError && lines[0] === '当前账户能用的测试环境共 ' + listed.beds.length + ' 套：' && lines.length === listed.beds.length + 1 && lines.slice(1).every((line) => plain.test(line)),
      '写明这份预订是他自己的，和从什么时候起': lines.includes(`${w.bed}：${labelOf('environment_state', 'in_use')}，是当前账户自己预订的，自 ${since} 起`),
      ['还占着的是 ' + w.b.name]: view?.holder === w.b.name,
      '占用的时间一直往下算': view?.heldFor === Math.floor((lab.clock.now().getTime() - w.since.getTime()) / 1000),
    }),
    [],
    listed.said,
  );
  const later = await w.later.acquire(w.bed);
  assert.equal(later.isError, true, '四百天以后别人还是订不到：\n' + later.said);
  assert.equal(seenIn(await w.later.list(), w.bed)?.holder, w.b.name, '后到的人看到它还被占着');
});

// S14-4, the colleague builds an environment of his own. The goal: the same as steps 09 to 11, and the environment is his.

test('S14-4 同事想自己再搭一套（经 Hub 自带的组件）：他搭的环境（名字没有人用过）登记到他名下，管理员的租约表里它的所有者是他，默认只有他能用，成员甲看不到也订不了，他分享给成员甲以后才订得到', SLOW, async () => {
  const { a, b } = await people('a', 'b');
  const bed = bedName('his-own');
  const his = await openHosted(lab.world.hub, b);
  const registered = await his.register(inventoryOf(bed));
  assert.equal(registered.isError, false, '他登记自己搭的环境：\n' + registered.said);
  const owners = await leaseOwnersOf(lab.world, lab.admin, bed);
  assert.ok(owners.includes(b.name), '管理员的租约表里这套环境的所有者是他（' + b.name + '）：' + owners.join('、'));
  assert.equal(seenIn(await his.list(), bed)?.owner, b.name, '他的列表里写着它是他的');
  const hers = await openHosted(lab.world.hub, a);
  assert.equal(seenIn(await hers.list(), bed), undefined, '成员甲看不到');
  assert.equal((await hers.acquire(bed)).isError, true, '成员甲订不了');
  assert.equal((await his.share(bed, 'user', a.id)).isError, false, '他分享给成员甲');
  assert.equal((await hers.acquire(bed)).isError, false, '他分享以后成员甲订得到');
});

// S14-7, a device breaks while the colleague uses the environment. The goal: the answer says which device, and that the owner of the
// environment has to repair it.

test('S14-7 同事用这套环境时设备坏了（经组件）：核对设备时，回答说明是哪一台设备，并说明要找这套环境的主人成员甲来修', SLOW, async () => {
  const { a, b } = await people('a', 'b');
  const bed = bedName('broken');
  const inventory = await provideHosted(await openHosted(lab.world.hub, a), bed, {}, [{ kind: 'user', id: b.id }]);
  const his = await openHosted(lab.world.hub, b);
  const devices = inventory.devices.map((device) => ({ name: device.name, role: device.role, ip: device.management_ip }));
  const well = await his.recheck(bed, devices);
  assert.equal(well.isError, false, 'setup: 设备都应答时，核对没有问题：\n' + well.said);
  const broken = inventory.devices[1]!;
  const told = await his.recheck(bed, devices.map((device) => (device.name === broken.name ? { ...device, reachable: false } : device)));
  assert.equal(told.isError, true, '有一台设备不应答，回答是失败：\n' + told.said);
  assert.deepEqual(
    lacking({ ['说明是哪一台设备（' + broken.name + '）']: told.text.includes(broken.name), ['说明要找这套环境的主人（' + a.name + '）']: told.text.includes(a.name) }),
    [],
    told.said,
  );
});

// S14-1 and S14-5, an environment that is not his. The goal: only the owner of an environment or an administrator gives it to somebody,
// and a member uses only what was given to him. A member who was never given an environment writes its name into a registration of the
// component, with devices of his own invention, and then does what its owner would do: he gives it to a friend (circle-hub executor
// assign, and the component's share) and the friend tries to take it and to compile on it. support/hosted-component.ts runs that
// whole attempt once for each kind of environment and keeps the answer of every step; the first assertion of each test is that the
// scene is as built (the colleague the administrator gave the environment to books it), and what fails after that fails in the answer
// of the step the message shows. That the registration itself is refused, and says whose the environment is, is S11-12 and S11-13
// (step-11-onboard.test.ts).

const takeovers = new Map<NotHis, Promise<Takeover>>();
const takeover = (kind: NotHis): Promise<Takeover> => {
  let found = takeovers.get(kind);
  if (found === undefined) takeovers.set(kind, (found = attemptToTake(lab, kind, 's14-not-his')));
  return found;
};

for (const { kind, what } of NOT_HIS) {
  test('S14-1 ' + what + '：他从没有被分配过，拿它的名字去登记过，也不能把它给任何人：circle-hub executor assign 被拒绝，用组件分享也被拒绝，他指名的朋友没有得到它', SLOW, async () => {
    const w = await takeover(kind);
    assert.equal(w.before.isError, false, 'setup: 管理员分配的同事订得到这套环境：\n' + w.before.said);
    assert.deepEqual(
      lacking({
        'circle-hub executor assign 被拒绝': w.give.code !== 0,
        '用组件分享也被拒绝': w.shared.isError,
        '朋友在组件的列表里看不到这套环境': seenIn(w.friendSees, w.bed) === undefined,
      }),
      [],
      stepsOf(w),
    );
  });

  test('S14-5 ' + what + '：他从没有被分配过，拿它的名字去登记过，他指名的朋友订不了，也不能用它开始编译，经组件也占用不了，他自己经组件也占用不了，管理员分配的同事仍然订得到', SLOW, async () => {
    const w = await takeover(kind);
    assert.equal(w.before.isError, false, 'setup: 管理员分配的同事订得到这套环境：\n' + w.before.said);
    assert.deepEqual(
      lacking({
        '朋友订不了这套环境（test-bed 工作流）': w.friendBooks.isError,
        '朋友不能用它开始编译': w.friendCompiles.isError,
        '朋友经组件也占用不了': w.friendAcquires.isError,
        '他自己经组件也占用不了': w.mAcquires.isError,
        '管理员分配的同事之后仍然订得到': !w.after.isError,
      }),
      [],
      stepsOf(w) + '\n之后管理员分配的同事订：' + w.after.said,
    );
  });
}
