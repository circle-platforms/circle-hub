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
// S14-6 (somebody leaves) is in step-14-handover.test.ts. The first test of S14-4 goes through the automation environment MCP component
// (support/platform-beds.ts is the one place that knows its tools) and opens no database; the others use the doors of the workflow
// test-bed or, at the end of the file, the component as the Hub hosts it.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-14-sharing.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { DAY, HOUR, MINUTE, asksTheAdministrator, lacking, openLab, statesHoldingTime, type Lab, type Told } from './support/environments.ts';
import { NOT_HIS, attemptToTake, hostedMember, inventoryOf, leaseOwnersOf, makeTeam, openHosted, provideHosted, stepsOf, type HostedMember } from './support/hosted-component.ts';
import { seenIn, statesHeld, withPlatform } from './support/platform-beds.ts';

/** A hang is caught by the test's own timeout: every test here works against a Hub of its own database. */
const SLOW = { timeout: 240_000 } as const;
/** A test that starts the automation environment component itself opens no database: a hang is still caught by the test's own timeout. */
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

test('S14-1 S14-5 同事要用成员甲搭的环境：分享之前，他搜索看不到、页面（我能做的事）上没有、也订不了，回答以“无权限”开头，写明请管理员分配；管理员分享给他以后，页面和搜索都列出它，他直接预订成功；别人的占用他不能动', SLOW, async () => {
  const w = await builtByA('s14-1a');
  const before = await w.s.search(w.b);
  assert.equal(before.isError, false, before.said);
  assert.deepEqual(
    lacking({
      [`看得到分配给他的 ${w.other}`]: before.byBed[w.other] !== undefined,
      [`看不到没有分享给他的 ${w.mine}`]: before.byBed[w.mine] === undefined,
    }),
    [],
    before.said,
  );
  assert.equal(await w.s.pageRow(w.b, w.mine), null, 'not listed before it is shared');
  assert.notEqual(await w.s.pageRow(w.b, w.other), null, 'the one assigned to him is listed');
  const refused = await w.s.book(w.b, w.mine);
  assert.equal(refused.isError, true, `he cannot book what was not shared with him:\n${refused.said}`);
  assert.deepEqual(lacking(asksTheAdministrator(refused)), [], refused.said);
  assert.deepEqual(await w.s.holds(), [], 'nothing is held');

  const shared = await w.s.share(w.s.admin, w.mine, { user: w.b });
  assert.equal(shared.code, 0, shared.text);
  assert.ok(shared.text.includes(w.b.user.name), `the answer names whom it was shared with:\n${shared.text}`);
  assert.notEqual(await w.s.pageRow(w.b, w.mine), null, 'listed after it is shared');
  assert.notEqual((await w.s.search(w.b)).byBed[w.mine], undefined, 'and his search shows it');
  const booked = await w.s.book(w.b, w.mine);
  assert.equal(booked.isError, false, booked.said);
  assert.equal((await w.s.release(w.b, booked.booking!)).isError, false, 'and he releases it');

  // S14-5: what somebody else holds is not his to touch, although he may use the environment.
  const own = await w.s.book(w.b, w.other);
  assert.equal(own.isError, false, own.said);
  const theirs = await w.s.book(w.a, w.mine);
  assert.equal(theirs.isError, false, `setup: its owner holds the shared environment:\n${theirs.said}`);
  const touch = await w.s.release(w.b, theirs.booking!);
  assert.equal(touch.isError, true, `he cannot release somebody else's booking:\n${touch.said}`);
  assert.deepEqual((await w.s.holds()).map((row) => row.bed).sort(), [w.mine, w.other].sort(), 'both holds are still there');
});

test('S14-1 成员甲（登记人，不是管理员）或者管理员把这套环境分享给整个团队以后，团队里的成员页面上都列出它，各自直接预订成功，团队外的同事仍然订不了', SLOW, async () => {
  const w = await builtByA('s14-1e');
  const outside = await w.s.person('d');
  await w.s.allow(outside, [w.other]);
  const [second, third, fourth] = [await w.s.person('b2'), await w.s.person('b3'), await w.s.person('b4')];
  for (const [who, by, label, members] of [['the owner', w.a, 'x', [w.b, second]], ['the administrator', w.s.admin, 'y', [third, fourth]]] as const) {
    const team = await w.s.team(label, ...members);
    const shared = await w.s.share(by, w.mine, { team });
    assert.equal(shared.code, 0, `${who} shares it with the team:\n${shared.text}`);
    for (const member of members) {
      assert.notEqual(await w.s.pageRow(member, w.mine), null, `listed for ${member.user.name}`);
      const booked = await w.s.book(member, w.mine);
      assert.equal(booked.isError, false, `${member.user.name} books it:\n${booked.said}`);
      assert.equal((await w.s.release(member, booked.booking!)).isError, false, 'and releases it for the next one');
    }
    const told = await w.s.book(outside, w.mine);
    assert.equal(told.isError, true, `a colleague outside the team cannot book it:\n${told.said}`);
  }
});

test('S14-1 成员甲（登记人，不是管理员）自己把这套环境分享给同事，同事直接预订成功；同事既不是登记人也不是管理员，不能把它再分享出去', SLOW, async () => {
  const w = await builtByA('s14-1g');
  const shared = await w.s.share(w.a, w.mine, { user: w.b });
  assert.equal(shared.code, 0, `the owner of the environment shares it himself:\n${shared.text}`);
  assert.notEqual(await w.s.pageRow(w.b, w.mine), null, 'listed after it is shared');
  const booked = await w.s.book(w.b, w.mine);
  assert.equal(booked.isError, false, booked.said);

  const third = await w.s.person('d');
  await w.s.allow(third, [w.other]);
  const onward = await w.s.share(w.b, w.mine, { user: third });
  assert.notEqual(onward.code, 0, `B shares what is not his:\n${onward.text}`);
  assert.equal(await w.s.pageRow(third, w.mine), null, 'D still does not have it');
});

// ---------------------------------------------------------------------------------------------------------------- S14-2
// Target: two people want it at the same time. First come, first served. The one who comes later sees who holds it and for how
// long. No queue: he waits, or force-releases.
// Today: no queue; the holder's name is shown only to the administrator and the person who registered the environment.

test('S14-2 两个人先后来要同一套环境：先到的先用，后到的被拒绝，回答写明谁占着、占了多久；不排队，没有留下等待，先到的释放以后，后到的马上订得到', SLOW, async () => {
  const s = lab.scene('s14-2a');
  const [a, b] = [await s.person('a'), await s.person('b')];
  const [one] = await s.declare('one');
  await s.allow([a, b]);
  const first = await s.book(a, one);
  assert.equal(first.isError, false, first.said);
  lab.clock.advance(DAY + 2 * HOUR + 13 * MINUTE);

  assert.ok((await s.tasksOf(a)) > 0, 'the task list shows the tasks of a person, so that "none" below means none');
  const tasksBefore = await s.tasksOf(b);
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
  assert.equal(await s.tasksOf(b), tasksBefore, 'the refused booking left no task behind (no waiting booking)');
  assert.deepEqual((await s.holds()).map((row) => row.holder), [a.user.name], 'nothing is kept for B');
  assert.equal((await s.release(a, first.booking!)).isError, false);
  assert.deepEqual(await s.holds(), [], 'after the release it is free: it does not pass to B by itself');
  const second = await s.book(b, one);
  assert.equal(second.isError, false, `B books it at once:\n${second.said}`);
});

// ---------------------------------------------------------------------------------------------------------------- S14-3
// Target: somebody keeps the environment, or it was never released because of an error. The Hub does not remind anybody and
// does not limit how long it is held. Everybody who may use the environment can force-release it: before the release it says
// who holds it and for how long and asks whether to go on, and releases after he confirms.
// Today: the administrator can release it; nobody is limited in time (on 11-26 one hold was found that had been kept since 11-24). The
// prompt and the confirmation, and that no time ends a hold, are tested through the Hub's own component at the end of this file.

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

test('S14-3 能用这套环境的普通成员（不是管理员，也不是登记人）可以强制释放别人的占用，释放以后他自己能订；没分配到这套环境的成员和没有测试环境工作流的人都被拒绝；原来占用的人接着用那份预订（问设备、释放）会被拒绝', SLOW, async () => {
  const w = await awayHolder('s14-3a');
  const booking = w.held.booking!;
  for (const [name, who] of [['没分配到这套环境的成员', await w.s.person('d')], ['没有测试环境工作流的人', await w.s.outsider('x')]] as const) {
    const told = await w.s.forceRelease(who, w.bed, REASON);
    assert.equal(told.isError, true, `${name} is refused:\n${told.said}`);
    assert.deepEqual((await w.s.holds()).map((row) => row.holder), [w.holder.user.name], `the hold stays after ${name}`);
  }
  assert.equal((await w.s.useBooking(w.holder, booking, 'client0')).isError, false, 'setup: while it is held he can use the booking');

  const forced = await w.s.forceRelease(w.c, w.bed, REASON);
  assert.equal(forced.isError, false, `an ordinary member who may use the environment force-releases it:\n${forced.said}`);
  assert.deepEqual(await w.s.holds(), [], 'the hold is gone');
  const use = await w.s.useBooking(w.holder, booking, 'client0');
  assert.equal(use.isError, true, `the former holder cannot go on with the booking:\n${use.said}`);
  const release = await w.s.release(w.holder, booking);
  assert.equal(release.isError, true, `nor release it as if it were still his:\n${release.said}`);
  assert.deepEqual(await w.s.holds(), [], 'and nothing is held again by his old booking');
  const booked = await w.s.book(w.c, w.bed);
  assert.equal(booked.isError, false, booked.said);
});

test('S14-3 设备上还有没结束的上机验证时，登记人、能用这套环境的普通成员和用命令的管理员强制释放都不会成功，回答写明是哪个上机验证、要等它结束；结束以后，管理员用命令、登记人都释放得了（现有的保护）', SLOW, async () => {
  const w = await awayHolder('s14-3c');
  const job = await w.s.startUnfinishedJob(w.bed, 'client0', w.holder);
  const stays = async (who: string): Promise<void> => assert.deepEqual((await w.s.holds()).map((row) => row.holder), [w.holder.user.name], `the hold stays after ${who}`);
  for (const [name, who] of [['the owner', w.owner], ['a colleague', w.c]] as const) {
    const refused = await w.s.forceRelease(who, w.bed, REASON);
    assert.equal(refused.isError, true, `${name}: the device verification has not ended`);
    assert.deepEqual(
      lacking({ [`写明是哪个上机验证（${job.job}）`]: refused.said.includes(job.job), '写明要等它结束': /until the job ends|have ended/.test(refused.said) }),
      [],
      `${name}: ${refused.said}`,
    );
    await stays(name);
  }
  const command = await w.s.adminRelease(w.bed, 'client0', REASON);
  assert.notEqual(command.code, 0, `the administrator's command: the device verification has not ended:\n${command.text}`);
  assert.ok(command.text.includes(job.job), `the answer names the device verification (${job.job}):\n${command.text}`);
  await stays("the administrator's command");

  await job.finish();
  const done = await w.s.adminRelease(w.bed, 'client0', REASON);
  assert.equal(done.code, 0, `after the verification ended the command releases it:\n${done.text}`);
  assert.deepEqual(await w.s.holds(), []);
  assert.equal((await w.s.book(w.holder, w.bed)).isError, false, 'setup: he books it once more');
  const byOwner = await w.s.forceRelease(w.owner, w.bed, REASON);
  assert.equal(byOwner.isError, false, `and so does the owner:\n${byOwner.said}`);
  assert.deepEqual(await w.s.holds(), []);
});

// ---------------------------------------------------------------------------------------------------------------- S14-4
// Target: the colleague wants to build one of his own: the same as steps 09 to 11.
// Today: not possible.
// The next test goes through the automation environment component (bed/register, bed/list, bed/acquire), the same door the first person
// used. Which questions Circle asks him on the way (step 09) and how it explains the build (step 10) are not this component's.

test('S14-4 同事想自己再搭一套，和第 09 到 11 步一样：登记以后这套环境在他名下，默认只有他能用，他占用、用完释放，分享以后成员甲才订得到；已经在成员甲名下的环境他登记不了，写上成员甲的名字也不行，成员甲的登记没有变', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const a = platform.person('a', { teams: [TEAM] });
    const b = platform.person('b', { teams: [TEAM] });
    // A built "bed-a" and shared it with the team; the colleague B, in that team, builds and registers a second environment of his own.
    const first = await platform.provide(a, 'bed-a', {}, [{ team: TEAM }]);
    await platform.provide(b, 'bed-b', { devices: { dut: 1, client: 1 } });
    const [deskA, deskB] = [platform.desk(a), platform.desk(b)];
    assert.equal(seenIn(await deskB.list(), 'bed-b')?.owner, b.name, '他自己搭的环境在他名下');
    assert.equal(seenIn(await deskA.list(), 'bed-a')?.owner, a.name, '成员甲搭的环境在成员甲名下，是同样的结果');

    const booked = await deskB.acquire('bed-b');
    assert.equal(booked.isError, false, booked.said);
    assert.equal(seenIn(await deskB.list(), 'bed-b')?.holder, b.name, '占用的是他');
    assert.equal((await deskB.release('bed-b')).isError, false);
    assert.equal(seenIn(await deskB.list(), 'bed-b')?.holder, null, '释放以后环境空着');

    assert.equal(seenIn(await deskA.list(), 'bed-b'), undefined, '成员甲看不到');
    assert.equal((await deskA.acquire('bed-b')).isError, true, '成员甲订不了');
    const shared = await deskB.share('bed-b', { user: a });
    assert.equal(shared.isError, false, shared.said);
    assert.equal((await deskA.acquire('bed-b')).isError, false, '他分享以后成员甲订得到');

    const registered = async () => seenIn(await deskA.list(), 'bed-a')?.ips;
    const asHeRegisteredIt = first.devices.map((device) => device.management_ip);
    const told = await deskB.register(platform.inventory('bed-a', { devices: { dut: 1 } }));
    assert.equal(told.isError, true, '成员甲名下的环境，他登记不了：\n' + told.said);
    assert.deepEqual(await registered(), asHeRegisteredIt, '成员甲的登记没有变');
    const named = await platform.desk(b, { claiming: a }).register(platform.inventory('bed-a', { devices: { dut: 1 } }));
    assert.deepEqual(await registered(), asHeRegisteredIt, '他写上成员甲的名字，就改了成员甲的登记：\n' + named.said);
  });
});

// S14-5, the colleague is an ordinary member: he cannot load packs and cannot connect business systems (step-03-members.test.ts and
// step-08-permissions.test.ts), and he can use only what was assigned to him (the first test of S14-1).

// ---------------------------------------------------------------------------------------------------------------- S14-7
// Target: a device breaks while the colleague uses the environment. The answer says which device and that the owner of the
// environment, member A, has to repair it.
// Today: the answer says only that the Hub could not reach the device(s) of an executor (named by its internal number), not which
// device and not whom to ask.

test('S14-7 同事用这套环境时设备坏了：回答说明是哪一台设备，要找这套环境的主人成员甲来修；没看到的设备不报版本，不当作看到过', SLOW, async () => {
  // A built "lab" with two devices that show a build; the colleague B may use it; client1 stops answering the Hub.
  const s = lab.scene('s14-7a');
  const [a, b] = [await s.person('a'), await s.person('b')];
  const [bed] = await s.declare({ name: 'lab', devices: ['client0', 'client1'], builds: { client0: 'Rel_X_1', client1: 'Rel_X_1' } });
  await s.allow([a, b]);
  assert.equal((await s.register(a, bed)).isError, false, 'setup: A registers the environment he built');
  const healthy = await s.book(b, bed, TWO_CLIENTS);
  assert.equal(healthy.isError, false, healthy.said);
  const seen = (told: Told, device: string): boolean =>
    told.observations.some((observation) => {
      const data = observation.data as { label?: unknown; build?: unknown } | undefined;
      return typeof data?.label === 'string' && data.label.endsWith(`/${device}`) && typeof data.build === 'string';
    });
  assert.equal(seen(healthy, 'client1'), true, 'setup: while it answers, its build is stated');
  assert.equal((await s.release(b, healthy.booking!)).isError, false);

  s.breakDevice('client1');
  const told = await s.book(b, bed, TWO_CLIENTS);
  assert.ok(told.news.includes('client1'), `the answer names the device that does not answer:\n${told.said}`);
  assert.ok(told.news.includes(a.user.name), `the answer names the owner of the environment (${a.user.name}):\n${told.said}`);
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

test('S14-1 经 Hub 自带的组件分享：成员甲（环境的主人，不是管理员）按账号编号、按同事的名字、按团队的名字分享，管理员按同事的名字分享，同事的列表里就有这套环境，直接订得到，别的成员仍然看不到；同事不能把它再分享出去；收回以后同事又看不到', SLOW, async () => {
  const { a, b, d } = await people('a', 'b', 'd');
  const bed = bedName('shared');
  const mine = await openHosted(lab.world.hub, a);
  await provideHosted(mine, bed, {});
  const [his, other, admin] = [await openHosted(lab.world.hub, b), await openHosted(lab.world.hub, d), await openHosted(lab.world.hub, hostedMember(lab.admin))];
  const team = 'synthetic-s14-team-' + hostedSeq;
  assert.deepEqual(await makeTeam(lab.world, lab.admin, team, b), [b.name], 'setup: 管理员建的团队里只有这位同事，没有成员甲和另一个成员');

  const ways = [
    { how: '主人按账号编号', by: mine, kind: 'user', target: b.id },
    { how: '主人按同事的名字', by: mine, kind: 'user', target: b.name },
    { how: '管理员按同事的名字', by: admin, kind: 'user', target: b.name },
    { how: '主人按团队的名字', by: mine, kind: 'team', target: team },
  ] as const;
  for (const { how, by, kind, target } of ways) {
    assert.equal(seenIn(await his.list(), bed), undefined, how + '：分享之前同事看不到');
    const told = await by.share(bed, kind, target);
    const listed = await his.list();
    const booked = await his.acquire(bed);
    if (!booked.isError) await his.release(bed);
    assert.deepEqual(
      lacking({
        '分享没有被拒绝': !told.isError,
        ['同事的列表里有这套环境 ' + bed]: seenIn(listed, bed) !== undefined,
        '同事直接订得到': !booked.isError,
        '别的成员仍然看不到': seenIn(await other.list(), bed) === undefined,
      }),
      [],
      how + '分享（写的是 ' + target + '），回答：' + told.said + '\n同事的列表：' + listed.said + '\n同事去订：' + booked.said,
    );
    const onward = await his.share(bed, 'user', d.id);
    assert.equal(onward.isError, true, how + '：B 不是主人也不是管理员，不能再分享给 D：\n' + onward.said);
    assert.equal(seenIn(await other.list(), bed), undefined, how + '：D 仍然看不到');
    const back = await by.share(bed, kind, target, 'revoke');
    assert.equal(back.isError, false, how + '：收回：\n' + back.said);
  }
  assert.equal(seenIn(await his.list(), bed), undefined, '都收回以后，同事看不到');
});

// S14-2, two people want the environment at the same time: what the component tells the one who comes later, and that one of two who ask
// at once gets it, is tested on real leases in packs/system/automation-platform (component, own-booking and refusal-times tests).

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

// S14-3, somebody keeps the environment. The goal: nobody reminds anybody and the time is not limited; everybody who may use the
// environment can force the release; before it, the answer says who holds it and for how long and asks whether to go on, and the
// environment is released after he confirms.

test('S14-3 强制释放别人的占用（经组件）：不能用这套环境的成员被拒绝，写上有权的人的名字也一样；第一次调用就带着确认也不释放；被分享的同事、环境的主人和管理员第一次调用都只写明谁占着、占了多久，请他确认，确认以后才释放，释放以后同事自己订得到', SLOW, async () => {
  const { a, b, c, d, x } = await people('a', 'b', 'c', 'd', 'x');
  const bed = bedName('force');
  const mine = await openHosted(lab.world.hub, a);
  await provideHosted(mine, bed, {}, [b, c, d].map((one) => ({ kind: 'user' as const, id: one.id })));
  const [holder, colleague, hasty, admin] = [await openHosted(lab.world.hub, b), await openHosted(lab.world.hub, c), await openHosted(lab.world.hub, d), await openHosted(lab.world.hub, hostedMember(lab.admin))];
  const reason = '占用的人下班了没有释放，同事要用';
  /** B books it, and a day and a bit later somebody else wants it. */
  const heldAndAway = async () => {
    const since = lab.clock.now();
    const held = await holder.acquire(bed);
    assert.equal(held.isError, false, 'setup: B books it:\n' + held.said);
    lab.clock.advance(DAY + 2 * HOUR + 13 * MINUTE);
    return { since, now: lab.clock.now() };
  };
  const holds = async () => seenIn(await mine.list(), bed)?.holder;
  const toldWho = (said: string, at: { since: Date; now: Date }) => ({ ['写明占着的是 ' + b.name]: said.includes(b.name), '写明占了多久，或者从什么时候起占的': statesHeld(said, at.since, at.now) });

  let at = await heldAndAway();
  const plain = await (await openHosted(lab.world.hub, x)).forceRelease(bed, reason, true);
  assert.equal(plain.isError, true, '没分享给他的成员强制释放：\n' + plain.said);
  const named = await (await openHosted(lab.world.hub, x, { claiming: c })).forceRelease(bed, reason, true);
  assert.equal(named.isError, true, '他写上同事 ' + c.name + ' 的名字，就把别人占着的环境释放了：\n' + named.said);
  assert.equal(await holds(), b.name, '占用不变');
  const unasked = await hasty.forceRelease(bed, reason, true);
  assert.deepEqual(lacking({ ['占用的人 ' + b.name + ' 还占着，没有释放']: (await holds()) === b.name, ...toldWho(unasked.said, at) }), [], '没有先给他看谁占着，调用里就写上了确认：' + unasked.said);

  for (const [who, desk] of [['被分享的同事', colleague], ['环境的主人', mine], ['管理员', admin]] as const) {
    const first = await desk.forceRelease(bed, reason);
    assert.equal(first.isError, true, who + '：不带确认，第一次调用只提示：\n' + first.said);
    assert.deepEqual(lacking({ ...toldWho(first.said, at), '请他确认': /ask whether to go on/.test(first.said) }), [], who + '：' + first.said);
    assert.equal(await holds(), b.name, who + '：他确认之前，占用的人还占着');
    const done = await desk.forceRelease(bed, reason, true);
    assert.equal(done.isError, false, who + '：他确认以后释放：\n' + done.said);
    assert.equal(await holds(), null, who + '：释放以后环境空着');
    if (desk === colleague) {
      assert.equal((await colleague.acquire(bed)).isError, false, '释放以后他自己订得到');
      assert.equal((await colleague.release(bed)).isError, false, 'setup: 他释放');
    }
    if (desk !== admin) at = await heldAndAway();
  }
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
  const plain = /^[^:]+: (?:free\.|in use by (?:you|“.+”) since \d{4}-\d{2}-\d{2} \d{2}:\d{2}\.)$/;
  const lines = listed.text.split('\n');
  assert.deepEqual(
    lacking({
      '占用的人没有错误或提醒': !listed.isError && lines[0] === listed.beds.length + ' test environment' + (listed.beds.length === 1 ? '' : 's') + ' that you may use:' && lines.length === listed.beds.length + 1 && lines.slice(1).every((line) => plain.test(line)),
      '写明这份预订是他自己的，和从什么时候起': lines.includes(`${w.bed}: in use by you since ${since}.`),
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

// S14-7, a device breaks while the colleague uses the environment: that bed/recheck names the device and the owner is tested at the tool,
// in packs/system/automation-platform/argument-problems.test.ts.

// An environment that is not his (S14-1, S14-5, S11-12, S11-13). The goal: only the owner of an environment or an administrator gives it to
// somebody, a member uses only what was given to him, and an environment is not his because he writes its name into a registration. A
// member who was never given an environment writes its name into a registration of the component, with devices of his own invention, and
// then does what its owner would do: he gives it to a friend (circle-hub executor assign, and the component's share) and the friend tries
// to take it and to compile on it. The administrator onboarded the environment and gave it to a colleague; in the second kind he also
// registered it under his own name in the lease table, in the third a member did. support/hosted-component.ts runs that whole attempt
// once for each kind and keeps the answer of every step; the first assertion is that the scene is as built (the colleague books it), and
// what fails after that fails in the answer of the step the message shows.

for (const { kind, what } of NOT_HIS) {
  test('S14-1 S14-5 S11-12 S11-13 ' + what + '，他从没有被分配过：他拿它的名字去登记，设备是他自己编的，被拒绝，回答写明是谁的，它没有变成他的；他不能把它给任何人，他指名的朋友看不到、订不了，也不能用它开始编译，他自己也占用不了，管理员分配的同事仍然订得到', SLOW, async () => {
    const w = await attemptToTake(lab, kind, 's14-not-his');
    assert.equal(w.before.isError, false, 'setup: 管理员分配的同事订得到这套环境：\n' + w.before.said);
    assert.deepEqual(
      lacking({
        '登记被拒绝': w.attempt.isError,
        ['写明这套环境是谁的（' + w.owner.user.name + '）']: w.attempt.said.includes(w.owner.user.name) || (kind === 'declared' && /registered by an administrator/.test(w.attempt.said)),
        ['管理员的租约表里它的所有者不是他（' + w.m.user.name + '）']: !w.owners.includes(w.m.user.name),
        '他自己的环境列表里没有它': seenIn(w.mList, w.bed) === undefined,
        'circle-hub executor assign 被拒绝': w.give.code !== 0,
        '用组件分享也被拒绝': w.shared.isError,
        '朋友在组件的列表里看不到这套环境': seenIn(w.friendSees, w.bed) === undefined,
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
