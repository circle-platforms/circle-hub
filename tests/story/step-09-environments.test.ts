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
// The target hands all of this to a new generic component, the automation environment MCP component, whose interface is not
// fixed yet. What today's doors can express is a test here; what only the component has (the model picks and starts the compile,
// the licence, the version server) is a test.todo that says what it waits for, with the expected effect in the comment above it.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-09-environments.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestUser } from '../../hub/server/testing-real.ts';
import { DAY, HOUR, MINUTE, asksTheAdministrator, lacking, openLab, statesHoldingTime, statesMoment, viewOf, type Booked, type Lab, type Scene } from './support/environments.ts';

/** A hang is caught by the test's own timeout: every test here works against a Hub of its own database. */
const SLOW = { timeout: 240_000 } as const;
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

// Expected: Circle reaches the environments through the generic automation environment component and the model picks one that
// fits and occupies it and starts the compile, without asking him anything. The component says only what is needed to choose
// and compile: the IP, the version, the licence and the like.
test.todo('S09-1 由大模型自己挑一套占用，开始编译，不问他（等自动化环境管理组件的设计定下来）');
test.todo('S09-1 自动化环境管理组件只给出 IP、版本、license 等必要信息（等自动化环境管理组件的设计定下来）');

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

// Expected: the environment is free, the device shows another build; Circle upgrades the device through the automation
// environment component, which fetches the build from the version server, and then starts the compile.
test.todo('S09-3 环境空着但设备上装的不是要测的版本：Circle 自己把版本装上再开始（等版本服务器组件和自动化环境管理组件的设计定下来）');
// Expected: before installing, the answer says how long the install takes.
test.todo('S09-3 装版本之前先说要多久（等版本服务器组件和自动化环境管理组件的设计定下来）');
// Expected: the version server is a generic component of its own: it serves the xml of the builds and the build download.
test.todo('S09-3 版本服务器是通用组件：提供 xml 服务和版本下载服务（等版本服务器组件的设计定下来）');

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

// Expected: the environment lacks a licence the cases need; the answer names the missing licence (today only the kind and the
// number of devices are checked, a missing licence shows when the device is used).
test.todo('S09-4 环境缺某项许可：回答说明缺哪一项许可（等自动化环境管理组件的设计定下来）');
// Expected: the answer says which original cases cannot be compiled because of what is missing; he decides to compile what
// can be compiled, or to complete the devices first.
test.todo('S09-4 说明哪些原始用例因此编不了，他决定先编能编的，或者补齐设备（等编译流程的任务）');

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
