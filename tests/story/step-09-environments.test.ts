// Story step 09, "开始编译前找环境": the member's Circle looks for a test environment before a compile starts. Written from the
// owner's target page, not from the code, and only through the doors a member and the administrator have today: the MCP calls
// of the workflow test-bed (support/environments.ts is the one place that knows them), the member's own page of the console and
// the circle-hub commands of the administrator. One case per group of tests; every test name starts with its case number.
//
//   S09-1  an environment he can use, devices and build fit      S09-2  every environment is held by others
//   S09-3  free, but the device shows another build              S09-4  the environment lacks devices or a licence
//   S09-5  he has no right to use test environments
//
// S09-6 to S09-9 (a mind map with faulty cases, a large map, the model, no manual) are not in this file.
//
// The target hands all of this to a new generic component, the automation environment MCP component, and to a version server
// component. Both exist now as MCP servers: the tests that use them say so in their comment and go through support/platform-beds.ts,
// the one place that knows their tools. Those tests need no database: each opens its own component, version server and synthetic
// devices. The other tests use the doors of the workflow test-bed (support/environments.ts).
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-09-environments.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestUser } from '../../hub/server/testing-real.ts';
import { DAY, HOUR, MINUTE, asksTheAdministrator, lacking, openLab, statesHoldingTime, statesMoment, viewOf, type Booked, type Lab, type Scene } from './support/environments.ts';
import {
  BUILD,
  PER_DEVICE_SECONDS,
  missingIn,
  seenIn,
  sha256Of,
  statesDuration,
  withPlatform,
  type CaseNeed,
  type PlatformScene,
} from './support/platform-beds.ts';

/** A hang is caught by the test's own timeout: every test here works against a Hub of its own database. */
const SLOW = { timeout: 240_000 } as const;
/** The tests of the automation environment component open no database: a hang is still caught by the test's own timeout. */
const PLATFORM = { timeout: 60_000 } as const;
/** A team of the component: the people who may use what its owner shares with the team. */
const TEAM = 'synthetic-team-net';
const ONE_CLIENT = { devices: [{ type: 'client', count: 1 }] };
const TWO_CLIENTS = { devices: [{ type: 'client', count: 2 }] };

let lab: Lab;
before(async () => {
  lab = await openLab();
}, SLOW);
after(async () => {
  await lab?.close();
});

// ---------------------------------------------------------------------------------------------------------------- S09-1
// Target: the Hub already has environments he may use whose devices and build fit. Circle gets them through the generic
// automation environment component, the model picks one and occupies it and starts the compile, and does not ask him. The
// component gives only what is needed: the IP, the version, the licence.
// Today: Circle picks one and occupies it, without asking him.

test('S09-1 管理员只分配一次：成员自己搜索，看到每套环境和每台设备现在的状态', SLOW, async () => {
  const s = lab.scene('s09-1a');
  const [a, m] = [await s.person('a'), await s.outsider('m')];
  const [busy, free] = await s.declare({ name: 'busy', devices: ['client0', 'client1'] }, 'free');
  await s.allow(a);
  await s.assign(m); // the administrator's one act for him
  const taken = await s.book(a, busy, ONE_CLIENT);
  assert.equal(taken.isError, false, `setup: A takes one device of ${busy}:\n${taken.said}`);

  const told = await s.search(m);
  assert.equal(told.isError, false, told.said);
  const of = (bed: string): string => told.byBed[bed] ?? '';
  assert.deepEqual(
    lacking({
      [`列出环境 ${busy}`]: of(busy) !== '',
      [`列出环境 ${free}`]: of(free) !== '',
      [`${busy} 逐台写出设备`]: ['client0', 'client1'].every((device) => of(busy).includes(device)),
      [`${busy} 写明被占的设备占用着、另一台空闲`]: of(busy).includes('占用') && of(busy).includes('空闲'),
      [`${free} 写明空闲`]: of(free).includes('空闲') && !of(free).includes('占用'),
    }),
    [],
    told.said,
  );
});

test('S09-1 管理员只分配一次：成员从搜索的回答里挑一套空闲的直接预订，中间不需要管理员再做任何事', SLOW, async () => {
  const s = lab.scene('s09-1b');
  const [a, m] = [await s.person('a'), await s.outsider('m')];
  const [busy, free] = await s.declare('busy', 'free');
  await s.allow(a);
  await s.assign(m); // the administrator's one act for him: the workflow and the environments
  assert.equal((await s.book(a, busy)).isError, false, 'setup: A holds one environment');

  const told = await s.search(m);
  const pick = told.beds.find((view) => view.fits && view.said.includes('空闲') && !view.said.includes('占用'));
  assert.equal(pick?.bed, free, `the environment the answer shows as free is ${free}:\n${told.said}`);
  const booked = await s.book(m, pick!.bed);
  assert.equal(booked.isError, false, booked.said);
  const holds = await s.holds();
  assert.ok(holds.some((row) => row.bed === free && row.holder === m.user.name), `he holds ${free}:\n${holds.map((row) => row.raw).join('\n')}`);
  assert.ok(holds.every((row) => row.bed !== busy || row.holder === a.user.name), 'the environment A holds is left alone');
});

/** Two environments whose devices show a build, looked at by the Hub when a colleague booked and released them. */
interface Versions {
  s: Scene;
  m: TestUser;
  match: string;
  other: string;
  seenAt: Date;
}
let versions: Promise<Versions> | null = null;
function versionedBeds(): Promise<Versions> {
  versions ??= (async () => {
    const s = lab.scene('s09-3v');
    const [seeder, m] = [await s.person('seeder'), await s.person('m')];
    const [match, other] = await s.declare({ name: 'match', builds: { client0: 'Rel_X_1' } }, { name: 'other', builds: { client0: 'Rel_X_2' } });
    await s.allow([seeder, m]);
    const seenAt = lab.clock.now();
    for (const bed of [match, other]) {
      const booked = await s.book(seeder, bed);
      assert.equal(booked.isError, false, `setup: the colleague books ${bed}:\n${booked.said}`);
      assert.equal((await s.release(seeder, booked.booking!)).isError, false, 'setup: and releases it');
    }
    lab.clock.advance(3 * HOUR);
    return { s, m, match, other, seenAt };
  })();
  return versions;
}

test('S09-1 设备和版本都合适：搜索按版本要求，写明版本一致的环境上次看到的版本和时间，一致的可以直接预订', SLOW, async () => {
  const v = await versionedBeds();
  const told = await v.s.search(v.m, { ...ONE_CLIENT, build: 'Rel_X_1' });
  assert.equal(told.isError, false, told.said);
  const fit = viewOf(told, v.match);
  assert.deepEqual(
    lacking({
      [`环境 ${v.match} 的版本和要的版本一致`]: fit?.build === 'match',
      '写明设备上看到的版本 Rel_X_1': fit?.said.includes('Rel_X_1') === true,
      '写明是什么时候看到的': statesMoment(fit?.said ?? '', v.seenAt),
    }),
    [],
    told.said,
  );
  const booked = await v.s.book(v.m, v.match, { ...ONE_CLIENT, build: 'Rel_X_1' });
  assert.equal(booked.isError, false, booked.said);
});

// The next tests go through the automation environment component (bed/list, bed/match, bed/acquire): Circle reaches the
// environments through it, the model picks one that fits and occupies it, and the component says only what is needed to choose
// and compile. Starting the compile itself is Circle's own step and is not tested here.

/** Member A built four environments and shared them with the team; the colleague is in that team. One is held by A. */
async function sharedBeds(platform: PlatformScene) {
  const a = platform.person('a', { teams: [TEAM] });
  const m = platform.person('m', { teams: [TEAM] });
  const team = [{ team: TEAM }];
  await platform.provide(a, 'bed-one', {}, team);
  await platform.provide(a, 'bed-two', {}, team);
  await platform.provide(a, 'bed-held', {}, team);
  await platform.provide(a, 'bed-other', { build: BUILD.next }, team);
  const held = await platform.desk(a).acquire('bed-held');
  assert.equal(held.isError, false, 'setup: A holds one of the environments:\n' + held.said);
  return { a, m, desk: platform.desk(m) };
}
const TWO_DUTS = { dut: 2 };

test('S09-1 由大模型自己挑一套占用，开始编译，不问他：有几套空闲又合适的环境时，他不用选，挑一套就能占用', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await sharedBeds(platform);
    const told = await w.desk.match({ build: BUILD.old, devices: TWO_DUTS });
    assert.equal(told.isError, false, told.said);
    const open = told.beds.filter((view) => view.fits === true && view.holder === null);
    assert.deepEqual(open.map((view) => view.bed).sort(), ['bed-one', 'bed-two'], '空闲又合适的是 bed-one 和 bed-two，别人占着的和版本不对的不在其中：\n' + told.said);
    const picked = await w.desk.acquire(open[0]!.bed, { need: { build: BUILD.old, devices: TWO_DUTS } });
    assert.equal(picked.isError, false, '挑中一套就占用，不再问他：\n' + picked.said);
    assert.notEqual(picked.booking, null, '占用得到一个预订：\n' + picked.said);
  });
});

test('S09-1 由大模型自己挑一套占用，开始编译，不问他：占用以后这套环境记在他名下，别人占着的和没挑的环境都没有变', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await sharedBeds(platform);
    const told = await w.desk.match({ build: BUILD.old, devices: TWO_DUTS });
    const pick = told.beds.find((view) => view.fits === true && view.holder === null)?.bed;
    assert.notEqual(pick, undefined, '有空闲又合适的环境：\n' + told.said);
    assert.equal((await w.desk.acquire(pick!, { need: { build: BUILD.old, devices: TWO_DUTS } })).isError, false);
    const holders = Object.fromEntries((await w.desk.list()).beds.map((view) => [view.bed, view.holder]));
    assert.deepEqual(holders, { 'bed-one': null, 'bed-two': null, 'bed-held': w.a.name, 'bed-other': null, [pick!]: w.m.name });
  });
});

/** A's one environment, shared with the team, and its inventory as the component has it. */
async function oneSharedBed(platform: PlatformScene) {
  const a = platform.person('a', { teams: [TEAM] });
  const m = platform.person('m', { teams: [TEAM] });
  const inventory = await platform.provide(a, 'bed-one', {}, [{ team: TEAM }]);
  return { a, m, inventory, desk: platform.desk(m) };
}

test('S09-1 自动化环境管理组件只给出 IP、版本、license 等必要信息：每套环境的回答里有各台设备的 IP、设备上装的版本、有哪些 license', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await oneSharedBed(platform);
    const answers = [
      ['列出他能用的环境', await w.desk.list()],
      ['按要测的版本匹配', await w.desk.match({ build: BUILD.old })],
    ] as const;
    for (const [how, told] of answers) {
      const view = seenIn(told, 'bed-one');
      assert.deepEqual(
        lacking({
          '每台设备的 IP': w.inventory.devices.every((device) => view?.said.includes(device.management_ip) === true),
          ['设备上装的版本 ' + BUILD.old]: view?.said.includes(BUILD.old) === true,
          '有哪些 license（LIC_SSL、LIC_HTTP2）': ['LIC_SSL', 'LIC_HTTP2'].every((licence) => view?.said.includes(licence) === true),
        }),
        [],
        how + '：' + told.said,
      );
    }
  });
});

test('S09-1 自动化环境管理组件只给出 IP、版本、license 等必要信息：不多给，回答里没有跳板机和网关的地址', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await oneSharedBed(platform);
    for (const [how, told] of [['列出他能用的环境', await w.desk.list()], ['按要测的版本匹配', await w.desk.match({ build: BUILD.old })]] as const) {
      assert.equal(told.isError, false, told.said);
      assert.ok(!told.said.includes(w.inventory.jump_host), how + '：回答里有跳板机的地址 ' + w.inventory.jump_host + '：\n' + told.said);
      assert.ok(!told.said.includes(w.inventory.gateway_endpoint), how + '：回答里有网关的地址：\n' + told.said);
    }
  });
});

test('S09-1 他能用的环境：没分享给他的环境不在回答里，在回答里的都是他能占用的', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const a = platform.person('a', { teams: [TEAM] });
    const m = platform.person('m', { teams: [TEAM] });
    await platform.provide(a, 'bed-shared', {}, [{ team: TEAM }]);
    await platform.provide(a, 'bed-private', {});
    const desk = platform.desk(m);
    assert.deepEqual((await desk.list()).beds.map((view) => view.bed), ['bed-shared']);
    assert.deepEqual((await desk.match({ build: BUILD.old })).beds.map((view) => view.bed), ['bed-shared']);
    assert.equal((await desk.acquire('bed-private')).isError, true, '没分享给他的环境他占用不了');
  });
});

test('S09-1 他能用的环境：写上别人的名字也占用不了只有别人能用的环境', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const a = platform.person('a', { teams: [TEAM] });
    const x = platform.person('x');
    await platform.provide(a, 'bed-private', {});
    const told = await platform.desk(x, { claiming: a }).acquire('bed-private');
    assert.equal(told.isError, true, '他写上成员甲的名字，就占用了只有成员甲能用的环境：\n' + told.said);
    assert.equal(seenIn(await platform.desk(a).list(), 'bed-private')?.holder, null, '这套环境没有被占');
  });
});

test('S09-1 他能用的环境：写上别人的名字也看不到只有别人能用的环境', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const a = platform.person('a', { teams: [TEAM] });
    const x = platform.person('x');
    await platform.provide(a, 'bed-private', {});
    const forged = platform.desk(x, { claiming: a });
    for (const [how, told] of [['列出', await forged.list()], ['匹配', await forged.match({ build: BUILD.old })]] as const) {
      assert.ok(told.isError || told.beds.every((view) => view.bed !== 'bed-private'), how + '：他写上成员甲的名字，就看到了只有成员甲能用的环境：\n' + told.said);
    }
  });
});

// The tests of the component in this file start it themselves, on loopback, through the start function its pack exports. Missing now:
// nothing starts it on an installed Hub (no part of the Hub's start-up, no circle-hub command), and the documentation skill does not
// say where a member's Circle connects to it. The version server is in the same state, and the only catalog it can serve is one held
// in memory.
test.todo('S09-1 Hub 里已经有他能用的环境：他的 Circle 连上装好的 Hub，就用得到自动化环境管理组件（缺入口：组件只由测试代码启动，Hub 的启动流程和 circle-hub 的命令里都没有启动它的地方，文档技能里也没有写成员的 Circle 连到哪里）');
test.todo('S09-3 环境空着但设备上装的不是要测的版本：装好的 Hub 上有版本服务器可用（缺入口：版本服务器只有保存在内存里的版本目录，没有读真实版本目录的实现，也没有启动它的命令）');

// ---------------------------------------------------------------------------------------------------------------- S09-2
// Target: there are test environments but others hold all of them. The component shows who holds each and for how long (every
// person who may use the environment sees it, not only the administrator and the owner). No queue: he waits, or force-releases
// (step 14).
// Today: no queue, and the holder's name is shown only to the administrator and the person who registered the environment.

/** Two environments, one held by A and one by C; B may use both and asks a day and a bit later. */
interface Crowded {
  s: Scene;
  a: TestUser;
  b: TestUser;
  c: TestUser;
  one: string;
  two: string;
  heldOne: Booked;
  heldTwo: Booked;
  asked: Date;
}
let crowded: Promise<Crowded> | null = null;
function crowdedBeds(): Promise<Crowded> {
  crowded ??= (async () => {
    const s = lab.scene('s09-2');
    const [a, b, c] = [await s.person('a'), await s.person('b'), await s.person('c')];
    const [one, two] = await s.declare('one', 'two');
    await s.allow([a, b, c]);
    const heldOne = await s.book(a, one);
    assert.equal(heldOne.isError, false, `setup: A books ${one}:\n${heldOne.said}`);
    lab.clock.advance(2 * HOUR);
    const heldTwo = await s.book(c, two);
    assert.equal(heldTwo.isError, false, `setup: C books ${two}:\n${heldTwo.said}`);
    lab.clock.advance(DAY + 45 * MINUTE);
    return { s, a, b, c, one, two, heldOne, heldTwo, asked: lab.clock.now() };
  })();
  return crowded;
}

test('S09-2 环境都被别人占着：搜索写明每套环境是谁占着、从什么时候起占的（能用这套环境的普通成员也看得到）', SLOW, async () => {
  const w = await crowdedBeds();
  const told = await w.s.search(w.b);
  assert.equal(told.isError, false, told.said);
  const of = (bed: string): string => told.byBed[bed] ?? '';
  assert.deepEqual(
    lacking({
      [`${w.one} 写明占着的是 ${w.a.user.name}`]: of(w.one).includes(w.a.user.name),
      [`${w.one} 写明从什么时候起占的`]: statesHoldingTime(of(w.one), w.heldOne.at, w.asked),
      [`${w.two} 写明占着的是 ${w.c.user.name}`]: of(w.two).includes(w.c.user.name),
      [`${w.two} 写明从什么时候起占的`]: statesHoldingTime(of(w.two), w.heldTwo.at, w.asked),
    }),
    [],
    told.said,
  );
});

test('S09-2 环境都被别人占着：想预订时被拒绝，回答写明是谁占着、从什么时候起占的', SLOW, async () => {
  const w = await crowdedBeds();
  const refused = await w.s.book(w.b, w.one);
  assert.equal(refused.isError, true, 'the environment is held, so the booking is refused');
  assert.deepEqual(
    lacking({
      [`写明占着的是 ${w.a.user.name}`]: refused.said.includes(w.a.user.name),
      '写明从什么时候起占的': statesHoldingTime(refused.said, w.heldOne.at, w.asked),
    }),
    [],
    refused.said,
  );
});

test('S09-2 环境都被别人占着：成员自己的页面（我能做的事）也写明是谁占着', SLOW, async () => {
  const w = await crowdedBeds();
  const row = await w.s.pageRow(w.b, w.one);
  assert.notEqual(row, null, 'the page lists the environment he may use');
  assert.ok(row!.includes(w.a.user.name), `the page row names the holder ${w.a.user.name}:\n${row}`);
});

test('S09-2 登记这套环境的人看得到是谁占着、从什么时候起（今天已有）', SLOW, async () => {
  const s = lab.scene('s09-2r');
  const [owner, a] = [await s.person('owner'), await s.person('a')];
  const [one] = await s.declare('one');
  await s.allow([owner, a]);
  assert.equal((await s.register(owner, one)).isError, false, 'setup: the owner registers the environment he built');
  const held = await s.book(a, one);
  assert.equal(held.isError, false, held.said);
  lab.clock.advance(5 * HOUR + 7 * MINUTE);

  const told = await s.search(owner);
  const seen = viewOf(told, one)?.said ?? '';
  assert.deepEqual(
    lacking({ [`写明占着的是 ${a.user.name}`]: seen.includes(a.user.name), '写明从什么时候起占的': statesHoldingTime(seen, held.at, lab.clock.now()) }),
    [],
    told.said,
  );
});

test('S09-2 不排队：被拒绝以后 Hub 里没有留下等待中的预订；占用人释放以后，后到的人马上能预订成功', SLOW, async () => {
  const s = lab.scene('s09-2q');
  const [a, b] = [await s.person('a'), await s.person('b')];
  const [one] = await s.declare('one');
  await s.allow([a, b]);
  const first = await s.book(a, one);
  assert.equal(first.isError, false, first.said);

  assert.ok((await s.tasksOf(a)) > 0, 'the task list shows the tasks of a person, so that "none" below means none');
  const tasksBefore = await s.tasksOf(b);
  const refused = await s.book(b, one);
  assert.equal(refused.isError, true, 'the environment is held, so the booking is refused');
  assert.deepEqual((await s.holds()).map((row) => row.holder), [a.user.name], 'only A holds; nothing is kept for B');
  assert.equal(await s.tasksOf(b), tasksBefore, 'the refused booking left no task of B behind (no waiting booking)');

  assert.equal((await s.release(a, first.booking!)).isError, false, 'A releases');
  assert.deepEqual(await s.holds(), [], 'nobody holds it after the release: it does not fall to B by itself (no queue)');
  const second = await s.book(b, one);
  assert.equal(second.isError, false, `B books it at once:\n${second.said}`);
  assert.deepEqual((await s.holds()).map((row) => row.holder), [b.user.name]);
});

// ---------------------------------------------------------------------------------------------------------------- S09-3
// Target: the environment is free but its devices do not carry the build to be tested. Circle installs the build itself and
// then starts, and says before installing how long it will take. Two generic components work together: the version server
// (an xml service and a version download service) and the automation environment component, which calls the version server to
// upgrade the device.
// Today: the workflow that installs a build exists (bed-install) but is assigned to nobody.

// The next tests go through the automation environment component (bed/match, bed/upgrade, bed/acquire), which installs the build
// through the version server; the devices are synthetic and the version server serves synthetic builds from memory.

/** A's environment, free, shared with the team: its devices show the old build, and the colleague wants to test the new one. */
async function freeBedWithOldBuild(platform: PlatformScene) {
  const a = platform.person('a', { teams: [TEAM] });
  const m = platform.person('m', { teams: [TEAM] });
  await platform.provide(a, 'bed-old', {}, [{ team: TEAM }]);
  return { a, m, bed: 'bed-old', desk: platform.desk(m) };
}

test('S09-3 环境空着但设备上装的不是要测的版本：Circle 自己把版本装上再开始，装完设备上是要测的版本，环境合适，占用得到', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await freeBedWithOldBuild(platform);
    const before = seenIn(await w.desk.match({ build: BUILD.next }), w.bed);
    assert.equal(before?.holder, null, '环境是空着的');
    assert.equal(before?.fits, false, '设备上装的是 ' + BUILD.old + '，不是要测的 ' + BUILD.next + '，不合适：\n' + before?.said);
    const installed = await w.desk.install(w.bed, BUILD.next);
    assert.equal(installed.isError, false, 'Circle 自己装，没有装上：\n' + installed.said);
    assert.deepEqual(Object.values(platform.fleet.builds()), [BUILD.next, BUILD.next], '装完以后被测设备上是要测的版本');
    const after = seenIn(await w.desk.match({ build: BUILD.next }), w.bed);
    assert.equal(after?.fits, true, '装完以后这套环境对要测的版本合适：\n' + after?.said);
    const started = await w.desk.acquire(w.bed, { need: { build: BUILD.next } });
    assert.equal(started.isError, false, '装完就能占用，开始编译：\n' + started.said);
  });
});

test('S09-3 环境空着但设备上装的不是要测的版本：装上的是版本服务器上要测的那个版本，设备拿到的内容和目录里的校验值对得上', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await freeBedWithOldBuild(platform);
    assert.equal((await w.desk.install(w.bed, BUILD.next)).isError, false);
    const stored = platform.versions.stored(BUILD.next);
    for (const device of ['dut0', 'dut1']) {
      const got = platform.fleet.received(device);
      assert.deepEqual(
        lacking({
          [device + ' 收到了要装的版本 ' + BUILD.next]: got?.build === BUILD.next,
          [device + ' 收到的内容就是版本服务器上这个版本的内容']: got !== null && sha256Of(got.bytes) === stored.entry.sha256,
        }),
        [],
        device + ' 收到：' + (got === null ? '什么也没有' : got.build),
      );
    }
  });
});

test('S09-3 装版本之前先说要多久：第一次回答就写明要多久，那时设备一台也没动', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await freeBedWithOldBuild(platform);
    const first = await w.desk.upgrade(w.bed, BUILD.next);
    const lengths = [PER_DEVICE_SECONDS[BUILD.next]! * 2, PER_DEVICE_SECONDS[BUILD.next]!];
    assert.deepEqual(
      lacking({
        '写明装一次要多久': statesDuration(first.said, lengths),
        '说的时候设备一台也没动': !platform.fleet.touched(),
      }),
      [],
      '第一次回答：\n' + first.said + '\n对设备做过的步骤：' + platform.fleet.calls().join('、'),
    );
  });
});

test('S09-3 版本服务器是通用组件：提供 xml 服务，目录是 xml，列出它有的每个版本', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const catalog = await platform.versions.catalog();
    assert.equal(catalog.status, 200, catalog.text);
    assert.deepEqual(
      lacking({
        '回答是 xml': /^\s*<\?xml/.test(catalog.text) && /xml/.test(catalog.type),
        '列出它有的每个版本': [BUILD.old, BUILD.next, BUILD.other].every((build) => catalog.entries.some((entry) => entry.build === build)),
      }),
      [],
      catalog.type + '\n' + catalog.text,
    );
  });
});

test('S09-3 版本服务器是通用组件：提供版本下载服务，下载到的就是目录里的那个版本，校验值对得上', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const entry = (await platform.versions.catalog()).entries.find((one) => one.build === BUILD.next);
    assert.notEqual(entry, undefined, '目录里有 ' + BUILD.next);
    const got = await platform.versions.get(entry!.download);
    assert.equal(got.status, 200, '按目录里的下载地址 ' + entry!.download + ' 下载');
    assert.deepEqual(
      lacking({
        '下载到的内容是这个版本的内容': Buffer.from(got.bytes).equals(Buffer.from(platform.versions.stored(BUILD.next).bytes)),
        '下载到的内容的校验值和目录里写的一样': sha256Of(got.bytes) === entry!.sha256,
      }),
      [],
      '目录里写的校验值 ' + entry!.sha256,
    );
  });
});

test('S09-3 版本服务器是通用组件：不认产品，几个产品的版本都提供，按目录里给的版本线只列那一线的版本', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const all = (await platform.versions.catalog()).entries;
    assert.ok(new Set(all.map((entry) => entry.product)).size >= 2, '服务器上有不止一个产品的版本：' + all.map((entry) => entry.product).join('、'));
    for (const [wanted, others] of [[BUILD.old, [BUILD.other]], [BUILD.other, [BUILD.old, BUILD.next]]] as const) {
      const line = all.find((entry) => entry.build === wanted)!;
      const only = await platform.versions.catalog(line.xml);
      assert.equal(only.status, 200, line.xml);
      assert.ok(only.entries.some((entry) => entry.build === wanted), line.xml + ' 里有 ' + wanted);
      for (const other of others) assert.ok(!only.entries.some((entry) => entry.build === other), line.xml + ' 里不该有别的产品线的 ' + other);
    }
  });
});

test('S09-3 环境空着但设备上装的不是要测的版本：搜索写明装的是什么、要的是什么、什么时候看到的，不把它当作合适的（今天已有）', SLOW, async () => {
  const v = await versionedBeds();
  const told = await v.s.search(v.m, { ...ONE_CLIENT, build: 'Rel_X_1' });
  assert.equal(told.isError, false, told.said);
  const off = viewOf(told, v.other);
  assert.deepEqual(
    lacking({
      '环境是空着的': off?.said.includes('空闲') === true,
      '版本不一致': off?.build === 'mismatch',
      '写明设备上装的是 Rel_X_2': off?.said.includes('Rel_X_2') === true,
      '写明要的是 Rel_X_1': off?.said.includes('Rel_X_1') === true,
      '写明是什么时候看到的': statesMoment(off?.said ?? '', v.seenAt),
    }),
    [],
    told.said,
  );
});

// ---------------------------------------------------------------------------------------------------------------- S09-4
// Target: the environment has too few devices (a kind of device is missing, or a licence). The answer says what is missing and
// which original cases cannot be compiled because of it. He decides: compile what can be compiled, or complete the devices.
// Today: only the kind and the number of devices are checked; a missing licence shows only when the device is used.

/** The facts a text must state to say what two clients wanted and one client there is lack. */
const shortage = (text: string): Record<string, boolean> => ({
  '缺的是哪种设备（客户端）': text.includes('客户端'),
  '要几台（2 台）': /2\s*台|需要\D{0,6}2/.test(text),
  '环境里有几台（1 台）': /1\s*台|(有|共|只有|仅)\D{0,3}1/.test(text),
});

test('S09-4 要两台设备而环境里只有一台：搜索写明每套环境缺什么', SLOW, async () => {
  const s = lab.scene('s09-4a');
  const m = await s.person('m');
  const [one, two] = await s.declare('one', 'two');
  await s.allow(m);
  const told = await s.search(m, TWO_CLIENTS);
  assert.equal(told.isError, false, told.said);
  for (const bed of [one, two]) {
    const view = viewOf(told, bed);
    assert.equal(view?.fits, false, `${bed} does not fit two clients:\n${told.said}`);
    assert.deepEqual(lacking(shortage(view?.said ?? '')), [], `${bed}: ${view?.said}`);
  }
});

test('S09-4 要两台设备而环境里只有一台：预订这套环境被拒绝，回答写明缺什么，什么也没有占下', SLOW, async () => {
  const s = lab.scene('s09-4b');
  const m = await s.person('m');
  const [one] = await s.declare('one');
  await s.allow(m);
  const refused = await s.book(m, one, TWO_CLIENTS);
  assert.equal(refused.isError, true, 'the environment cannot serve two clients');
  assert.deepEqual(lacking(shortage(refused.said)), [], refused.said);
  assert.deepEqual(await s.holds(), [], 'nothing is held');
});

test('S09-4 要两台设备而每套环境都只有一台：没有指定环境、让 Hub 挑时，回答写明缺什么，不只是「没有合适的」', SLOW, async () => {
  const s = lab.scene('s09-4c');
  const m = await s.person('m');
  await s.declare('one', 'two');
  await s.allow(m);
  const refused = await s.book(m, null, TWO_CLIENTS);
  assert.equal(refused.isError, true, 'no environment has two clients');
  assert.deepEqual(lacking(shortage(refused.said)), [], refused.said);
  assert.deepEqual(await s.holds(), [], 'nothing is held');
});

// The next tests go through the automation environment component (bed/match, bed/acquire). What the original cases of a mind map
// need is handed to it as a list; working that list out of a real mind map is the compile flow's step and is not tested here.

/** One environment of two devices under test, a client and a server, with two licences; the colleague may use it. */
async function smallBed(platform: PlatformScene) {
  const a = platform.person('a', { teams: [TEAM] });
  const m = platform.person('m', { teams: [TEAM] });
  await platform.provide(a, 'bed-small', {}, [{ team: TEAM }]);
  return { a, m, bed: 'bed-small', desk: platform.desk(m) };
}

/** Four original cases: two can be compiled here, one needs a third device under test and one a licence this environment lacks. */
const CASES: CaseNeed[] = [
  { id: 'TC-1', devices: { dut: 1 }, licenses: ['LIC_HTTP2'] },
  { id: 'TC-2', devices: { dut: 3 } },
  { id: 'TC-3', devices: { client: 1 }, licenses: ['LIC_WAF'] },
  { id: 'TC-4', devices: { client: 1, server: 1 } },
];

test('S09-4 环境缺某项许可：搜索说明缺哪一项许可，不把这套环境当作合适的', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await smallBed(platform);
    const told = await w.desk.match({ licenses: ['LIC_SSL', 'LIC_WAF'] });
    assert.equal(told.isError, false, told.said);
    assert.deepEqual(
      lacking({
        '不把这套环境当作合适的': seenIn(told, w.bed)?.fits === false,
        '写明缺的是 LIC_WAF': told.gaps[w.bed]?.licenses.includes('LIC_WAF') === true && told.said.includes('LIC_WAF'),
        '有的 LIC_SSL 不说成缺': told.gaps[w.bed]?.licenses.includes('LIC_SSL') !== true,
      }),
      [],
      told.said,
    );
  });
});

test('S09-4 环境缺某项许可：占用被拒绝，回答说明缺哪一项许可，什么也没占下', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await smallBed(platform);
    const refused = await w.desk.acquire(w.bed, { need: { licenses: ['LIC_WAF'] } });
    assert.equal(refused.isError, true, '缺许可，占用被拒绝');
    assert.ok(refused.said.includes('LIC_WAF'), '回答写明缺的是 LIC_WAF：\n' + refused.said);
    assert.equal(seenIn(await w.desk.list(), w.bed)?.holder, null, '什么也没占下');
  });
});

test('S09-4 说明哪些原始用例因此编不了：回答点名因缺设备或缺许可编不了的用例，也说明能编的是哪几条', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await smallBed(platform);
    const told = await w.desk.match({ cases: CASES });
    assert.equal(told.isError, false, told.said);
    const gap = told.gaps[w.bed];
    assert.deepEqual(
      lacking({
        '编不了的是 TC-2（缺设备）和 TC-3（缺许可）': JSON.stringify([...(gap?.blocked ?? [])].sort()) === JSON.stringify(['TC-2', 'TC-3']),
        '能编的是 TC-1 和 TC-4': JSON.stringify([...(gap?.compilable ?? [])].sort()) === JSON.stringify(['TC-1', 'TC-4']),
        '说明缺什么：缺设备': (gap?.devices ?? []).some((line) => line.includes('dut')),
        '说明缺什么：缺许可 LIC_WAF': (gap?.licenses ?? []).includes('LIC_WAF'),
      }),
      [],
      told.said,
    );
  });
});

test('S09-4 他决定之前什么也没占：回答把两条路摆给他（先编能编的，或者补齐设备）', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await smallBed(platform);
    const refused = await w.desk.acquire(w.bed, { cases: CASES });
    assert.equal(refused.isError, true, '有原始用例编不了，他还没决定，不替他占');
    assert.deepEqual(
      lacking({ '说明可以先编能编的': /能编|可编/.test(refused.text), '说明可以补齐设备': /补齐/.test(refused.text) }),
      [],
      refused.said,
    );
    assert.equal(seenIn(await w.desk.list(), w.bed)?.holder, null, '什么也没占下');
  });
});

test('S09-4 他决定先编能编的：占用得到，回答写明编哪几条、哪几条编不了', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await smallBed(platform);
    const taken = await w.desk.acquire(w.bed, { cases: CASES, partial: true });
    assert.equal(taken.isError, false, taken.said);
    const told = missingIn(taken);
    assert.deepEqual(
      lacking({
        '编的是 TC-1 和 TC-4': JSON.stringify([...told.compilable].sort()) === JSON.stringify(['TC-1', 'TC-4']),
        '编不了的是 TC-2 和 TC-3': JSON.stringify([...told.blocked].sort()) === JSON.stringify(['TC-2', 'TC-3']),
      }),
      [],
      taken.said,
    );
    assert.equal(seenIn(await w.desk.list(), w.bed)?.holder, w.m.name, '这套环境占在他名下');
  });
});

test('S09-4 他决定先补齐设备：补齐以后原来编不了的用例能编了，直接占用得到', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await smallBed(platform);
    assert.equal((await w.desk.acquire(w.bed, { cases: CASES })).isError, true, 'setup: 补齐之前占用被拒绝');
    const complete = platform.inventory(w.bed, { devices: { dut: 3, client: 1, server: 1 }, licenses: ['LIC_SSL', 'LIC_HTTP2', 'LIC_WAF'] });
    const registered = await platform.desk(w.a).register(complete);
    assert.equal(registered.isError, false, '环境的主人补齐设备和许可以后重新登记：\n' + registered.said);
    const told = await w.desk.match({ cases: CASES });
    assert.deepEqual(told.gaps, {}, '补齐以后没有缺的：\n' + told.said);
    assert.equal(seenIn(told, w.bed)?.fits, true, told.said);
    const taken = await w.desk.acquire(w.bed, { cases: CASES });
    assert.equal(taken.isError, false, taken.said);
  });
});

// ---------------------------------------------------------------------------------------------------------------- S09-5
// Target: he has no right to use test environments. The answer says to ask the administrator to assign them.
// Today: the answer comes when the workflow test-bed is not assigned to him (the first two tests). A member who has the
// workflow but no test environment assigned is not stopped: he can still search and book, because the assignment of the
// environments only decides which ones his own page lists (the next two tests fail for that reason).
// The rest of the case for ordinary members, that they cannot load packs or connect business systems, is tested in
// step-03-members.test.ts.

test('S09-5 他没有使用测试环境的权限（没分配测试环境工作流）：搜索得到「无权限」，写明请管理员分配', SLOW, async () => {
  const s = lab.scene('s09-5a');
  const outsider = await s.outsider('x');
  await s.declare('one');
  const told = await s.search(outsider);
  assert.deepEqual(lacking(asksTheAdministrator(told)), [], told.said);
});

test('S09-5 他没有使用测试环境的权限（没分配测试环境工作流）：预订得到「无权限」，写明请管理员分配，什么也没占下', SLOW, async () => {
  const s = lab.scene('s09-5b');
  const outsider = await s.outsider('x');
  const [one] = await s.declare('one');
  const told = await s.book(outsider, one);
  assert.deepEqual(lacking(asksTheAdministrator(told)), [], told.said);
  assert.deepEqual(await s.holds(), [], 'nothing is held');
});

test('S09-5 他有测试环境工作流但没有被分配任何测试环境：搜索得到「无权限」，写明请管理员分配', SLOW, async () => {
  const s = lab.scene('s09-5c');
  const [member, other] = [await s.person('x'), await s.person('y')];
  await s.declare('one');
  await s.allow(other); // the environment exists and somebody else may use it
  const told = await s.search(member);
  assert.deepEqual(lacking(asksTheAdministrator(told)), [], told.said);
});

test('S09-5 他有测试环境工作流但没有被分配任何测试环境：预订得到「无权限」，写明请管理员分配，什么也没占下', SLOW, async () => {
  const s = lab.scene('s09-5d');
  const [member, other] = [await s.person('x'), await s.person('y')];
  const [one] = await s.declare('one');
  await s.allow(other);
  const told = await s.book(member, one);
  assert.deepEqual(lacking(asksTheAdministrator(told)), [], told.said);
  assert.deepEqual(await s.holds(), [], 'nothing is held');
});

test('S09-5 管理员把测试环境分配给他以后，他就预订得到', SLOW, async () => {
  const s = lab.scene('s09-5e');
  const member = await s.person('x');
  const [one] = await s.declare('one');
  await s.allow(member);
  const booked = await s.book(member, one);
  assert.equal(booked.isError, false, booked.said);
});
