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
// component. Both exist now. The tests of S09-1 that use the first go through support/hosted-component.ts, the one place that knows how
// it is reached on the Hub; the version server needs no database (support/platform-beds.ts). The other tests use the doors of the
// workflow test-bed (support/environments.ts).
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-09-environments.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestUser } from '../../hub/server/testing-real.ts';
import { DAY, HOUR, MINUTE, asksTheAdministrator, lacking, openLab, statesHoldingTime, statesMoment, viewOf, type Booked, type Lab, type Scene } from './support/environments.ts';
import { hostedMember, openHosted, provideHosted, type HostedMember } from './support/hosted-component.ts';
import { BUILD, seenIn, sha256Of, withPlatform } from './support/platform-beds.ts';

/** A hang is caught by the test's own timeout: every test here works against a Hub of its own database. */
const SLOW = { timeout: 240_000 } as const;
/** The test of the version server opens no database: a hang is still caught by the test's own timeout. */
const PLATFORM = { timeout: 60_000 } as const;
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

test('S09-1 S15-6 管理员只分配一次：用户自己搜索，看到每套环境和每台设备现在的状态，从回答里挑一套空闲的直接预订，中间不需要管理员再做任何事；预订时也可以写明要哪个版本（S15-6）', SLOW, async () => {
  const s = lab.scene('s09-1a');
  const [a, m] = [await s.person('a'), await s.outsider('m')];
  const [busy, free] = await s.declare({ name: 'busy', devices: ['client0', 'client1'] }, 'free');
  await s.allow(a);
  await s.assign(m); // the administrator's one act for him: the workflow and the environments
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
      [`${busy} 写明被占的设备占用着、另一台空闲`]: of(busy).includes('in use') && of(busy).includes('as free'),
      [`${free} 写明空闲`]: of(free).includes('as free') && !of(free).includes('in use'),
    }),
    [],
    told.said,
  );

  const pick = told.beds.find((view) => view.fits && view.said.includes('as free') && !view.said.includes('in use'));
  assert.equal(pick?.bed, free, `the environment the answer shows as free is ${free}:\n${told.said}`);
  const booked = await s.book(m, pick!.bed);
  assert.equal(booked.isError, false, booked.said);
  const holds = await s.holds();
  assert.ok(holds.some((row) => row.bed === free && row.holder === m.user.name), `he holds ${free}:\n${holds.map((row) => row.raw).join('\n')}`);
  assert.ok(holds.every((row) => row.bed !== busy || row.holder === a.user.name), 'the environment A holds is left alone');

  // S15-6: he books it once more and says which build he wants; nobody has looked at its devices yet, so that is no reason to refuse.
  assert.equal((await s.release(m, booked.booking!)).isError, false, 'he releases it');
  const forVersion = await s.book(m, pick!.bed, { ...ONE_CLIENT, build: 'Rel_X_9' });
  assert.equal(forVersion.isError, false, `a booking that names the build succeeds as usual:\n${forVersion.said}`);
  assert.notEqual(forVersion.booking, null, `and is a run of its own:\n${forVersion.said}`);
});

test('S09-1 S09-3 按版本搜索：版本一致的环境写明上次看到的版本和时间，可以直接预订；装的不是要测的版本，写明装的是什么、要的是什么、什么时候看到的，不把它当作合适的（今天已有）', SLOW, async () => {
  // Two environments whose devices show a build, looked at by the Hub when a colleague booked and released them.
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

  const told = await s.search(m, { ...ONE_CLIENT, build: 'Rel_X_1' });
  assert.equal(told.isError, false, told.said);
  const [fit, off] = [viewOf(told, match), viewOf(told, other)];
  assert.deepEqual(
    lacking({
      [`环境 ${match} 的版本和要的版本一致`]: fit?.build === 'match',
      [`${match} 写明设备上看到的版本 Rel_X_1`]: fit?.said.includes('Rel_X_1') === true,
      [`${match} 写明是什么时候看到的`]: statesMoment(fit?.said ?? '', seenAt),
      [`环境 ${other} 是空着的`]: off?.said.includes('as free') === true,
      [`${other} 版本不一致`]: off?.build === 'mismatch',
      [`${other} 写明设备上装的是 Rel_X_2`]: off?.said.includes('Rel_X_2') === true,
      [`${other} 写明要的是 Rel_X_1`]: off?.said.includes('Rel_X_1') === true,
      [`${other} 写明是什么时候看到的`]: statesMoment(off?.said ?? '', seenAt),
    }),
    [],
    told.said,
  );
  const booked = await s.book(m, match, { ...ONE_CLIENT, build: 'Rel_X_1' });
  assert.equal(booked.isError, false, booked.said);
});

// The next tests go through the automation environment component (bed/list, bed/match, bed/acquire): Circle reaches the environments
// through it, the model picks one that fits and occupies it, and the component says only what is needed to choose and compile. Starting
// the compile itself is Circle's own step and is not tested here. They reach the component the way a member's Circle does once it is
// connected to an installed Hub: the Hub of this file is assembled the way circle-hub serve assembles it, nobody starts the component,
// adds an address or an account for it, and the Hub names it in its discovery document (tests/acceptance/64-hosted-components.test.ts
// compares the entry and the list of tools). A member's Circle takes the address from that document and calls it with the token he uses
// for the Hub (support/hosted-component.ts is the one place that knows how). The version server is not hosted by the Hub yet and the
// only catalog it can serve is one held in memory; the todo below says so.

/** Members of the file's Hub are new for each test: the names of a Hub are its own. */
let hostedSeq = 0;
async function hostedPeople<K extends string>(...labels: K[]): Promise<Record<K, HostedMember>> {
  const tag = ++hostedSeq;
  const people = {} as Record<K, HostedMember>;
  for (const label of labels) people[label] = hostedMember(await lab.world.person('synthetic-s09-1-' + label + '-' + tag));
  return people;
}
const hostedBed = (label: string): string => 's09-1-' + hostedSeq + '-' + label;
const FREE_BUILD = 'Rel_X_1';

test('S09-1 管理员把一套环境分配给他（circle-hub executor assign）：他的 Circle 通过组件列出他能用的环境，这套环境在里面，没分配给他的不在', SLOW, async () => {
  const s = lab.scene('s09-1-given');
  const [m, x] = [await s.person('m'), await s.person('x')];
  const [given, other] = await s.declare('given', 'other');
  await s.assign(m, [given]);
  await s.assign(x, [other]);
  const booked = await s.book(m, given);
  assert.equal(booked.isError, false, 'setup: 分配是真的，他按工作流订得到：\n' + booked.said);
  assert.equal((await s.release(m, booked.booking!)).isError, false, 'setup: 订完释放');
  const listed = await (await openHosted(lab.world.hub, hostedMember(m))).list();
  assert.equal(listed.isError, false, listed.said);
  assert.deepEqual(
    lacking({
      ['列出分配给他的 ' + given]: seenIn(listed, given) !== undefined,
      ['没分配给他的 ' + other + ' 不在里面']: seenIn(listed, other) === undefined,
    }),
    [],
    '管理员分配了 ' + given + '，他通过组件列出的环境：\n' + listed.said,
  );
});

test('S09-1 由大模型自己挑一套占用，开始编译，不问他：每套环境写明各台设备的 IP、装的版本、有哪些 license，不多给跳板机和网关的地址；列出、对照、占用三个工具都没有要求 Circle 先问用户；有几套空闲又合适的环境时，挑一套就占用成功', SLOW, async () => {
  const { a, m } = await hostedPeople('a', 'm');
  const beds = { one: hostedBed('one'), two: hostedBed('two'), held: hostedBed('held'), other: hostedBed('other') };
  const mine = await openHosted(lab.world.hub, a);
  const shared = [{ kind: 'user' as const, id: m.id }];
  const inventory = await provideHosted(mine, beds.one, {}, shared);
  await provideHosted(mine, beds.two, {}, shared);
  await provideHosted(mine, beds.held, {}, shared);
  await provideHosted(mine, beds.other, { build: 'Rel_X_2' }, shared);
  assert.equal((await mine.acquire(beds.held)).isError, false, 'setup: 成员甲占着其中一套');
  const him = await openHosted(lab.world.hub, m);
  const tools = await him.tools();
  assert.deepEqual(
    lacking(Object.fromEntries(['bed/list', 'bed/match', 'bed/acquire'].map((name) => [name + ' 不要求先问使用者', tools.find((tool) => tool.name === name)?.asksPerson === false]))),
    [],
    '组件列出的工具标注：' + JSON.stringify(tools.map((tool) => [tool.name, tool.asksPerson])),
  );
  for (const [how, answer] of [['列出他能用的环境', await him.list()], ['按要测的版本对照', await him.match({ build: FREE_BUILD })]] as const) {
    assert.equal(answer.isError, false, answer.said);
    const view = seenIn(answer, beds.one);
    assert.deepEqual(
      lacking({
        '每台设备的 IP': inventory.devices.every((device) => view?.said.includes(device.management_ip) === true),
        ['设备上装的版本 ' + FREE_BUILD]: view?.said.includes(FREE_BUILD) === true,
        '有哪些 license（LIC_SSL、LIC_HTTP2）': ['LIC_SSL', 'LIC_HTTP2'].every((licence) => view?.said.includes(licence) === true),
        '不给跳板机的地址': !answer.said.includes(inventory.jump_host),
        '不给网关的地址': !answer.said.includes(inventory.gateway_endpoint),
      }),
      [],
      how + '：' + answer.said,
    );
  }
  const told = await him.match({ build: FREE_BUILD, devices: { dut: 2 } });
  assert.equal(told.isError, false, told.said);
  const open = told.beds.filter((view) => view.fits === true && view.holder === null);
  assert.deepEqual(open.map((view) => view.bed).sort(), [beds.one, beds.two].sort(), '空闲又合适的是 ' + beds.one + ' 和 ' + beds.two + '，别人占着的和版本不对的不在其中：\n' + told.said);
  const picked = await him.acquire(open[0]!.bed, { need: { build: FREE_BUILD, devices: { dut: 2 } } });
  assert.equal(picked.isError, false, '挑中一套就占用，不再问他：\n' + picked.said);
  assert.notEqual(picked.booking, null, '占用得到一个预订：\n' + picked.said);
  const holders = Object.fromEntries((await him.list()).beds.map((view) => [view.bed, view.holder]));
  assert.deepEqual(holders, { [beds.one]: null, [beds.two]: null, [beds.held]: a.name, [beds.other]: null, [open[0]!.bed]: m.name }, '占用以后这套环境记在他名下，别的都没有变');
});

test('S09-1 他能用的环境：没分享给他的环境不在组件的回答里，在回答里的都是他能占用的，没分享给他的他占用不了', SLOW, async () => {
  const { a, m } = await hostedPeople('a', 'm');
  const [shared, hidden] = [hostedBed('shared'), hostedBed('private')];
  const mine = await openHosted(lab.world.hub, a);
  await provideHosted(mine, shared, {}, [{ kind: 'user', id: m.id }]);
  await provideHosted(mine, hidden, {});
  const him = await openHosted(lab.world.hub, m);
  assert.deepEqual((await him.list()).beds.map((view) => view.bed), [shared]);
  assert.deepEqual((await him.match({ build: FREE_BUILD })).beds.map((view) => view.bed), [shared]);
  const tried = await him.acquire(hidden);
  assert.equal(tried.isError, true, '没分享给他的环境他占用不了：\n' + tried.said);
  assert.equal(seenIn(await mine.list(), hidden)?.holder, null, '这套环境没有被占');
});

test('S09-1 他能用的环境：写上别人的名字也占用不了只有别人能用的环境（经 Hub 自带的组件）', SLOW, async () => {
  const { a, x } = await hostedPeople('a', 'x');
  const bed = hostedBed('private');
  const mine = await openHosted(lab.world.hub, a);
  await provideHosted(mine, bed, {});
  const forged = await openHosted(lab.world.hub, x, { claiming: { id: a.id, name: a.name } });
  const told = await forged.acquire(bed);
  assert.equal(told.isError, true, '他写上成员甲的名字，就占用了只有成员甲能用的环境：\n' + told.said);
  assert.equal(seenIn(await mine.list(), bed)?.holder, null, '这套环境没有被占');
  assert.equal((await mine.acquire(bed)).isError, false, '对照：成员甲自己占用它，占得到');
});

test('S09-1 他能用的环境：写上别人的名字也看不到只有别人能用的环境（经 Hub 自带的组件）', SLOW, async () => {
  const { a, x } = await hostedPeople('a', 'x');
  const bed = hostedBed('private');
  await provideHosted(await openHosted(lab.world.hub, a), bed, {});
  const forged = await openHosted(lab.world.hub, x, { claiming: { id: a.id, name: a.name } });
  assert.notEqual(seenIn(await (await openHosted(lab.world.hub, a)).list(), bed), undefined, '对照：成员甲自己列得出这套环境');
  for (const [how, told] of [['列出', await forged.list()], ['对照', await forged.match({ build: FREE_BUILD })]] as const) {
    assert.ok(told.isError || told.beds.every((view) => view.bed !== bed), how + '：他写上成员甲的名字，就看到了只有成员甲能用的环境：\n' + told.said);
  }
});

test.todo('S09-3 环境空着但设备上装的不是要测的版本：装好的 Hub 上有版本服务器可用（缺入口：版本服务器只有保存在内存里的版本目录，没有读真实版本目录的实现，也没有启动它的命令）');

// ---------------------------------------------------------------------------------------------------------------- S09-2
// Target: there are test environments but others hold all of them. The component shows who holds each and for how long (every
// person who may use the environment sees it, not only the administrator and the owner). No queue: he waits, or force-releases; the
// refused booking and that nothing waits for him are tested in step-14-sharing.test.ts.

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

test('S09-2 环境都被别人占着：搜索写明每套环境是谁占着、从什么时候起占的（能用这套环境的普通用户也看得到），他自己的页面（我能做的事）也写明是谁占着', SLOW, async () => {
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
  const row = await w.s.pageRow(w.b, w.one);
  assert.notEqual(row, null, 'the page lists the environment he may use');
  assert.ok(row!.includes(w.a.user.name), `the page row names the holder ${w.a.user.name}:\n${row}`);
});

// ---------------------------------------------------------------------------------------------------------------- S09-3
// Target: the environment is free but its devices do not carry the build to be tested. Circle installs the build itself and
// then starts, and says before installing how long it will take. Two generic components work together: the version server
// (an xml service and a version download service) and the automation environment component, which calls the version server to
// upgrade the device. How Circle installs a build, says first how long it takes and gets what the version server has is tested in
// step-15-new-version.test.ts; the version server itself, which serves synthetic builds from memory, is tested here.

test('S09-3 版本服务器是通用组件：目录是 xml，列出它有的每个版本；下载到的就是目录里的那个版本，校验值对得上；不认产品，几个产品的版本都提供，按目录里给的版本线只列那一线的版本', PLATFORM, async () => {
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

    const entry = catalog.entries.find((one) => one.build === BUILD.next);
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

    const all = catalog.entries;
    assert.ok(new Set(all.map((one) => one.product)).size >= 2, '服务器上有不止一个产品的版本：' + all.map((one) => one.product).join('、'));
    for (const [wanted, others] of [[BUILD.old, [BUILD.other]], [BUILD.other, [BUILD.old, BUILD.next]]] as const) {
      const line = all.find((one) => one.build === wanted)!;
      const only = await platform.versions.catalog(line.xml);
      assert.equal(only.status, 200, line.xml);
      assert.ok(only.entries.some((one) => one.build === wanted), line.xml + ' 里有 ' + wanted);
      for (const other of others) assert.ok(!only.entries.some((one) => one.build === other), line.xml + ' 里不该有别的产品线的 ' + other);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------- S09-4
// Target: the environment has too few devices (a kind of device is missing, or a licence). The answer says what is missing and
// which original cases cannot be compiled because of it. He decides: compile what can be compiled, or complete the devices.
// Today: only the kind and the number of devices are checked; a missing licence shows only when the device is used.

/** The facts a text must state to say what two clients wanted and one client there is lack. */
const shortage = (text: string): Record<string, boolean> => ({
  '缺的是哪种设备（客户端）': text.includes('client'),
  '要几台（2 台）': /Needed devices[^.\n]*: 2/.test(text),
  '环境里有几台（1 台）': /The test environment has 1/.test(text),
});

test('S09-4 要两台设备而每套环境都只有一台：预订其中一套，或者没有指定环境、让 Hub 挑，都被拒绝，回答写明缺什么，不只是“没有合适的”，什么也没有占下', SLOW, async () => {
  const s = lab.scene('s09-4b');
  const m = await s.person('m');
  const [one] = await s.declare('one', 'two');
  await s.allow(m);
  for (const [how, bed] of [['the environment he names', one!], ['the Hub picks', null]] as const) {
    const refused = await s.book(m, bed, TWO_CLIENTS);
    assert.equal(refused.isError, true, how + ': no environment has two clients');
    assert.deepEqual(lacking(shortage(refused.said)), [], how + ': ' + refused.said);
    assert.deepEqual(await s.holds(), [], how + ': nothing is held');
  }
});

// Which original cases an environment can compile, what a missing licence or device keeps from being compiled, and the two ways out (the
// cases that can run first, or the environment completed first) are tested at the tools of the automation environment component, in
// packs/system/automation-platform/argument-problems.test.ts.

// ---------------------------------------------------------------------------------------------------------------- S09-5
// Target: he has no right to use test environments. The answer says to ask the administrator to assign them.
// Today: the answer comes when the workflow test-bed is not assigned to him. A member who has the
// workflow but no test environment assigned is not stopped: he can still search and book, because the assignment of the
// environments only decides which ones his own page lists.
// The rest of the case for ordinary members, that they cannot load packs or connect business systems, is tested in
// step-03-members.test.ts.

test('S09-5 他没有使用测试环境的权限：没分配测试环境工作流的，和有工作流但没有被分配任何测试环境的，搜索和预订都得到“无权限”，写明请管理员分配，什么也没占下', SLOW, async () => {
  const s = lab.scene('s09-5a');
  const [outsider, member, other] = [await s.outsider('x'), await s.person('x'), await s.person('y')];
  const [one] = await s.declare('one');
  await s.allow(other); // the environment exists and somebody else may use it
  for (const [how, told] of [['no workflow, search', await s.search(outsider)], ['no workflow, booking', await s.book(outsider, one!)], ['no environment, search', await s.search(member)], ['no environment, booking', await s.book(member, one!)]] as const) {
    assert.deepEqual(lacking(asksTheAdministrator(told)), [], how + ': ' + told.said);
  }
  assert.deepEqual(await s.holds(), [], 'nothing is held');
});
