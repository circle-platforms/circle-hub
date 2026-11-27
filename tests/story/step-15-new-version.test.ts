// Step 15, a new version of the product is out and he says "compile again with the new version": what the Hub tells Circle about
// the commands that changed from the old version to the new one, the booking of an environment for a version, and the parts of the
// goal that wait for a design (installing a version on the devices, a version without a manual).
// Written from the owner's target page, not from the code, and only through the doors a member's Circle has (the MCP tools).
//
// A test whose name ends with （今天已有） describes what the Hub does today and must keep doing; the other tests describe the
// goal and fail until it is built; a test.todo waits for a design that is not settled, and says for which one.
// The tests of S15-2, S15-5 and S15-6 that install a version go through the new automation environment MCP component and the version
// server (support/platform-beds.ts is the one place that knows their tools); they open no database and use synthetic devices.
// S15-1 (the manual and command tree of a new version are read straight from the connected platforms, no sync) is one effect with
// S08-2 and S09-9, which the owner has now decided how to build (the knowledge base is a cache): its tests, with the story of
// a version nobody synced, are in step-08-questions.test.ts. The test of S15-1 below is the half that exists today.
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-15-new-version.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import type { Bed } from '../acceptance/support/hub.ts';
import type { McpClient } from '../acceptance/support/mcp.ts';
import { lacking } from './support/environments.ts';
import { BUILD, PER_DEVICE_SECONDS, seenIn, sha256Of, statesDuration, withPlatform, type PlatformScene } from './support/platform-beds.ts';
import { allowBeds, declareBeds } from './support/s05-14/beds.ts';
import { openWorld, type World } from './support/s05-14/world.ts';
import {
  COMMAND_CHANGES,
  askCommandChanges,
  askVersion,
  bookForVersion,
  buildSiteWithNewerTree,
  cleanup,
  memberOf,
  openKnowledgeBed,
  readVersionNodes,
} from './support/knowledge.ts';
import { lacks } from './support/story-hub.ts';

const cleanups = cleanup();
let postgres: TemporaryPostgres;
let bed: Bed;
let member: McpClient;
/** The build the member compiled with, and the new one: the command tree of the second differs from the first in two commands. */
let builds: { older: string; newer: string };

before(
  async () => {
    postgres = await startPostgres();
    const site = await buildSiteWithNewerTree();
    builds = { older: site.older, newer: site.newer };
    bed = await openKnowledgeBed(cleanups, { postgres, packs: ['maintenance-sweep', 'regression-scope'], buildSite: site.files, syncTwoName: { includeUnreleased: true }, syncOneName: false });
    // The knowledge of a product is read through a workflow bound to the product line: the member has one (case-location).
    member = (await memberOf(bed, 'synthetic-member-a', ['case-location', 'maintenance-sweep', 'regression-scope', 'source-read'])).circle;
  },
  { timeout: 240_000 },
);

after(async () => {
  await cleanups.closeAll();
  await postgres?.stop();
});

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The tests of the automation environment component open no database: a hang is still caught by the test's own timeout. */
const PLATFORM = { timeout: 60_000 } as const;
/** A team of the component: the people who may use what its owner shares with the team. */
const TEAM = 'synthetic-team-net';

/** A built "bed-hold" and shared it with the team; the member, in that team, holds it: its devices show the old build. */
async function heldWithOldBuild(platform: PlatformScene) {
  const a = platform.person('a', { teams: [TEAM] });
  const m = platform.person('m', { teams: [TEAM] });
  await platform.provide(a, 'bed-hold', {}, [{ team: TEAM }]);
  const held = await platform.desk(m).acquire('bed-hold', { need: { build: BUILD.old } });
  assert.equal(held.isError, false, 'setup: he holds the environment:\n' + held.said);
  return { a, m, bed: 'bed-hold', desk: platform.desk(m) };
}

/** The time an install of this build takes on the two devices under test, and on one of them. */
const installTimes = (build: string): number[] => [PER_DEVICE_SECONDS[build]! * 2, PER_DEVICE_SECONDS[build]!];

// ------------------------------------------------------------------------------------------------------------------ S15-1

test('S15-1 新版本的命令树问得到，而且是新版本自己的，不是旧版本的（今天已有；今天要管理员先同步，同步在这个文件开始前做过）', async () => {
  const newer = await askVersion(member, { build: builds.newer });
  const older = await askVersion(member, { build: builds.older });
  assert.equal(newer.isError, false, newer.said);
  assert.equal(older.isError, false, older.said);
  const newerRoot = (newer.out.run as { root?: string } | undefined)?.root;
  const olderRoot = (older.out.run as { root?: string } | undefined)?.root;
  assert.ok(newerRoot && olderRoot && newerRoot !== olderRoot, '两个版本各有自己的资料：' + newer.said);
  assert.match((await readVersionNodes(member, newerRoot, COMMAND_CHANGES.changed)).said, /1\.\.120/, '新版本里这条命令的范围是新的');
  assert.match((await readVersionNodes(member, olderRoot, COMMAND_CHANGES.changed)).said, /1\.\.60/, '旧版本里这条命令的范围还是旧的');
  assert.deepEqual((await readVersionNodes(member, newerRoot, COMMAND_CHANGES.removed)).out.nodes ?? [], [], '删掉的命令在新版本里没有');
  assert.ok(((await readVersionNodes(member, olderRoot, COMMAND_CHANGES.removed)).out.nodes ?? []).length > 0, '删掉的命令在旧版本里还有');
});

// ------------------------------------------------------------------------------------------------------------------ S15-2

// The goal: the devices of the environment he holds show another build than the new one; Circle installs the new build itself once it
// holds the environment, and says first how long that takes; as in step 09 the automation environment component calls the version
// server component to install it. The next tests go through the component (bed/acquire, bed/upgrade, bed/list); the devices are
// synthetic and the version server serves synthetic builds from memory.

test('S15-2 设备上要装新版本：他占用环境以后，Circle 自己装，装完设备上是新版本，他还占着这套环境', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    const installed = await w.desk.upgrade(w.bed, BUILD.next);
    assert.equal(installed.isError, false, installed.said);
    assert.deepEqual(Object.values(platform.fleet.builds()), [BUILD.next, BUILD.next], '装完以后被测设备上是新版本');
    const after = seenIn(await w.desk.list(), w.bed);
    assert.deepEqual(after?.builds, [BUILD.next], '环境上显示的是新版本：\n' + after?.said);
    assert.equal(after?.holder, w.m.name, '他还占着这套环境');
  });
});

test('S15-2 设备上要装新版本：由自动化环境组件调用版本服务器升级，设备拿到的是版本服务器上新版本的内容', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    assert.equal((await w.desk.upgrade(w.bed, BUILD.next)).isError, false);
    const stored = platform.versions.stored(BUILD.next);
    for (const device of ['dut0', 'dut1']) {
      const got = platform.fleet.received(device);
      assert.deepEqual(
        lacking({
          [device + ' 收到了新版本 ' + BUILD.next]: got?.build === BUILD.next,
          [device + ' 收到的内容就是版本服务器上新版本的内容']: got !== null && sha256Of(got.bytes) === stored.entry.sha256,
        }),
        [],
        device + ' 收到：' + (got === null ? '什么也没有' : got.build),
      );
    }
  });
});

test('S15-2 设备上要装新版本：装之前先说要多久，第一次回答就写明要多久，那时设备一台也没动', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    const first = await w.desk.upgrade(w.bed, BUILD.next);
    assert.deepEqual(
      lacking({
        '写明装一次要多久': statesDuration(first.said, installTimes(BUILD.next)),
        '说的时候设备一台也没动': !platform.fleet.touched(),
      }),
      [],
      '第一次回答：\n' + first.said + '\n对设备做过的步骤：' + platform.fleet.calls().join('、'),
    );
  });
});

test('S15-2 设备上要装新版本：没分享给他的成员不能往这套环境上装，设备一台也没动', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    const x = platform.person('x');
    const told = await platform.desk(x).upgrade(w.bed, BUILD.next);
    assert.deepEqual(
      lacking({ '被拒绝': told.isError, '设备一台也没动': !platform.fleet.touched() }),
      [],
      '没分享给他的成员往上装版本：\n' + told.said + '\n对设备做过的步骤：' + platform.fleet.calls().join('、'),
    );
  });
});

test('S15-2 设备上要装新版本：没分享给他的成员，写上占用人的名字也不能往这套环境上装，设备一台也没动', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    const x = platform.person('x');
    const told = await platform.desk(x, { claiming: w.m }).upgrade(w.bed, BUILD.next);
    assert.deepEqual(
      lacking({ '被拒绝': told.isError, '设备一台也没动': !platform.fleet.touched() }),
      [],
      '他写上 ' + w.m.name + ' 的名字，就往别人占着的环境上装了版本：\n' + told.said + '\n对设备做过的步骤：' + platform.fleet.calls().join('、'),
    );
  });
});

test('S15-2 设备上要装新版本：这套环境被同事占着时，不往上装，设备一台也没动', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const a = platform.person('a', { teams: [TEAM] });
    const m = platform.person('m', { teams: [TEAM] });
    await platform.provide(a, 'bed-hold', {}, [{ team: TEAM }]);
    assert.equal((await platform.desk(a).acquire('bed-hold')).isError, false, 'setup: 成员甲占着这套环境');
    const told = await platform.desk(m).upgrade('bed-hold', BUILD.next);
    assert.deepEqual(
      lacking({ '被拒绝': told.isError, '设备一台也没动': !platform.fleet.touched() }),
      [],
      '同事占着这套环境，他往上装版本：\n' + told.said + '\n对设备做过的步骤：' + platform.fleet.calls().join('、'),
    );
  });
});

// ------------------------------------------------------------------------------------------------------------------ S15-3

test('S15-3 新旧两个版本的命令有变化：Hub 列出哪些命令被删了、哪些命令被改了', async () => {
  const told = await askCommandChanges(member, { from: builds.older, to: builds.newer });
  assert.equal(told.isError, false, told.said);
  assert.deepEqual(
    lacks(told.said, {
      '列出被删的命令，写明是删除': new RegExp(escaped(COMMAND_CHANGES.removed) + '[^\\n]{0,20}删除'),
      '列出被改的命令，写明是修改': new RegExp(escaped(COMMAND_CHANGES.changed) + '[^\\n]{0,20}修改'),
    }),
    [],
    '回答没有说明这些事实。成员看到的回答：\n' + told.said,
  );
});

test('S15-3 没有变化的命令不在名单里，被删的不会说成被改，被改的不会说成被删', async () => {
  const told = await askCommandChanges(member, { from: builds.older, to: builds.newer });
  for (const unchanged of COMMAND_CHANGES.unchanged) assert.ok(!told.said.includes(unchanged), unchanged + ' 没有变，不该在名单里\n' + told.said);
  assert.doesNotMatch(told.said, new RegExp(escaped(COMMAND_CHANGES.removed) + '[^\\n]{0,20}修改'), '被删的命令不是被改');
  assert.doesNotMatch(told.said, new RegExp(escaped(COMMAND_CHANGES.changed) + '[^\\n]{0,20}删除'), '被改的命令不是被删');
});

test('S15-3 回归范围也按同样的两个版本列出同样的两条命令变化', async () => {
  const told = await askCommandChanges(member, { from: builds.older, to: builds.newer }, 'regression-scope');
  assert.equal(told.isError, false, told.said);
  assert.deepEqual(
    lacks(told.said, {
      '列出被删的命令，写明是删除': new RegExp(escaped(COMMAND_CHANGES.removed) + '[^\\n]{0,20}删除'),
      '列出被改的命令，写明是修改': new RegExp(escaped(COMMAND_CHANGES.changed) + '[^\\n]{0,20}修改'),
    }),
    [],
    '回答没有说明这些事实。成员看到的回答：\n' + told.said,
  );
});

test('S15-3 新旧两个版本的命令一样：名单里没有命令（今天已有）', async () => {
  const told = await askCommandChanges(member, { from: builds.older, to: builds.older });
  assert.equal(told.isError, false, told.said);
  for (const path of [COMMAND_CHANGES.removed, COMMAND_CHANGES.changed, ...COMMAND_CHANGES.unchanged]) assert.ok(!told.said.includes(path), path + ' 没有变，不该在名单里\n' + told.said);
});

// S15-3, 等上一版自动化用例的对照入口定下来. The goal: of the automation cases compiled with the previous version, Circle lists
// the ones that must change because a command changed, and fixes them. The part that is the Hub's: it names, for every changed
// command, the cases of the previous version that use it (the document, the node and the title of the original case, and the
// automation case compiled from it), so that Circle knows which to rewrite; the rewriting is the model's and the Hub verifies the
// new cases when they are submitted. Today the sweep counts the cases attached to every changed command ("删除 0 条") but a case
// is attached only after an administrator seeded the version line and a run located its mind map in it, and the sweep knows the
// original cases, not the automation cases compiled from them. The test will compile one case that uses the changed command with
// the older build, run the sweep over the two builds, and check that the answer names that case and no other.
test.todo('S15-3 上一版的自动化用例里，哪些因为命令变了要改：Hub 列出受影响的用例，Circle 改好（等上一版自动化用例的对照入口定下来）');

// ------------------------------------------------------------------------------------------------------------------ S15-4

// S15-4, 等 knowledge-flow 的设计定下来. The goal: the document server does not have the manual of the new version yet. The
// answer says there is no manual and lets him choose: wait until the documents are published, or go on by force; going on by force
// means the development's spec documents, the SVN and the like are set up as the knowledge source in knowledge-flow, hung under
// the knowledge tree, and then the compile starts. The test will ask for a version that has a command tree but no manual, check
// that the answer offers exactly these two ways, take the second, give a spec folder of the document server and a path of the SVN as
// sources, and check that the compile starts on a tree that holds what those sources say, labelled as written from the spec and
// not from a manual. Today the compile cannot start (the answer only says the version has no material yet and the
// administrator must sync), and without knowledge-flow there is nothing to go on by force with.
test.todo('S15-4 文档服务器上还没有新版本的手册：说明没有手册，让他选等文档发布或强行继续，强行继续就把 spec 文档、SVN 设成 knowledge-flow 的知识库源再编译（等 knowledge-flow 的设计定下来）');

// ------------------------------------------------------------------------------------------------------------------ S15-5

// The goal: installing the new version on a device fails. The answer says at which step it failed, and the device is left in a state it
// can be recovered from (a physical environment). The next tests make a synthetic device fail at one step of the install and go through
// the component (bed/upgrade); they check what the member is told and what was done to the devices.

test('S15-5 设备装新版本失败：说明失败在哪台设备、哪一步（写入镜像时失败）', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    platform.fleet.failAt('dut0', 'apply_image', 'synthetic write error');
    const told = await w.desk.upgrade(w.bed, BUILD.next);
    assert.equal(told.isError, true, '装失败，回答是失败：\n' + told.said);
    assert.deepEqual(
      lacking({ '写明失败的设备 dut0': told.text.includes('dut0'), '写明失败在写入镜像这一步（apply_image）': told.text.includes('apply_image') }),
      [],
      told.said,
    );
  });
});

test('S15-5 设备装新版本失败：失败在别的设备、别的一步时，回答说的就是那台设备、那一步（第二台设备传包时失败）', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    platform.fleet.failAt('dut1', 'transfer_to_bed', 'synthetic connection reset');
    const told = await w.desk.upgrade(w.bed, BUILD.next);
    assert.equal(told.isError, true, told.said);
    assert.deepEqual(
      lacking({
        '写明失败的设备 dut1': told.text.includes('dut1'),
        '写明失败在传包这一步（transfer_to_bed）': told.text.includes('transfer_to_bed'),
        '不把它说成别的步骤': !told.text.includes('apply_image'),
        '不把它说成第一台设备': !told.text.includes('dut0'),
      }),
      [],
      told.said,
    );
  });
});

test('S15-5 设备装新版本失败：设备保持在能恢复的状态，失败以后不再往这台设备上做下一步，别的设备一台也没动', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    platform.fleet.failAt('dut0', 'apply_image', 'synthetic write error');
    assert.equal((await w.desk.upgrade(w.bed, BUILD.next)).isError, true);
    const calls = platform.fleet.calls();
    assert.deepEqual(
      lacking({
        '失败的那一步是对这台设备做的最后一步': calls.at(-1) === 'apply_image:dut0',
        '别的设备一台也没动': !calls.some((call) => call.endsWith(':dut1')),
      }),
      [],
      '对设备做过的步骤：' + calls.join('、'),
    );
  });
});

test('S15-5 设备装新版本失败：回答说明设备现在是什么状态、怎么恢复，没有核对过就不说已经退回原来的版本', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    platform.fleet.failAt('dut0', 'apply_image', 'synthetic write error');
    const told = await w.desk.upgrade(w.bed, BUILD.next);
    assert.deepEqual(
      lacking({
        '说明怎么恢复': /恢复/.test(told.said),
        '没有从设备上读回原来的版本，就不说已经退回': !/已(?:自动)?(?:回退|退回|回到|恢复)/.test(told.said),
      }),
      [],
      told.said,
    );
  });
});

test('S15-5 设备装新版本失败：没装成功的版本不写进登记，环境上还是原来的版本，对新版本仍然不合适', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    platform.fleet.failAt('dut0', 'apply_image', 'synthetic write error');
    assert.equal((await w.desk.upgrade(w.bed, BUILD.next)).isError, true);
    const listed = seenIn(await w.desk.list(), w.bed);
    assert.deepEqual(listed?.builds, [BUILD.old], '环境上显示的还是原来的版本：\n' + listed?.said);
    assert.equal(seenIn(await w.desk.match({ build: BUILD.next }), w.bed)?.fits, false, '对新版本仍然不合适');
  });
});

// ------------------------------------------------------------------------------------------------------------------ S15-6

let world: Promise<World> | null = null;
/** The Hub with the test environments: one is declared for the booking of the next test. */
const environments = (): Promise<World> => (world ??= openWorld({ repositoryPacks: ['test-bed'] }));
after(async () => {
  await (await world?.catch(() => undefined))?.close();
});

test('S15-6 占用一套环境时可以写明要哪个版本（今天已有）', { timeout: 240_000 }, async () => {
  const hub = await environments();
  const person = await hub.person('synthetic-member-b');
  const inventory = await declareBeds(hub, 'story-s15-inventory', [{ name: 'story-bed-versions', device: 'client0', address: '192.0.2.21' }]);
  await allowBeds(hub, inventory, person);
  const booked = await bookForVersion(await hub.mcp(person), inventory, 'story-bed-versions', builds.newer);
  assert.equal(booked.isError, false, '写明要的版本，预订照常成功：\n' + booked.said);
  assert.ok(booked.out.run, '预订成了一次运行：\n' + booked.said);
});

// The goal: one environment runs several versions in turn; when he holds it he says which version he wants, and when he switches versions
// Circle first says how long installing that version takes and only then installs. The next tests go through the automation environment
// component (bed/acquire, bed/upgrade): the member's Circle says the environment is used for several versions in turn, and the first
// answer then stops before anything is installed.

test('S15-6 一套环境要轮流跑几个版本：占用时说要哪个版本，设备上装的就是这个版本时，占用得到', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const a = platform.person('a', { teams: [TEAM] });
    const m = platform.person('m', { teams: [TEAM] });
    await platform.provide(a, 'bed-turns', {}, [{ team: TEAM }]);
    const told = await platform.desk(m).acquire('bed-turns', { need: { build: BUILD.old } });
    assert.equal(told.isError, false, told.said);
    assert.equal(seenIn(await platform.desk(m).list(), 'bed-turns')?.holder, m.name, '占在他名下');
  });
});

test('S15-6 一套环境要轮流跑几个版本：占用时说要哪个版本，设备上装的是另一个版本时，不当作合适的占下来，设备一台也没动', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const a = platform.person('a', { teams: [TEAM] });
    const m = platform.person('m', { teams: [TEAM] });
    await platform.provide(a, 'bed-turns', {}, [{ team: TEAM }]);
    const told = await platform.desk(m).acquire('bed-turns', { need: { build: BUILD.next } });
    assert.deepEqual(
      lacking({
        '没有把设备上装着另一个版本的环境当作合适的占下来': told.isError,
        '这套环境没有被占': seenIn(await platform.desk(m).list(), 'bed-turns')?.holder === null,
        '设备一台也没动': !platform.fleet.touched(),
      }),
      [],
      told.said,
    );
  });
});

test('S15-6 一套环境要轮流跑几个版本：换版本时先说明装版本要多久，第一次回答写明要多久并请他确认，设备一台也没动', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    const told = await w.desk.upgrade(w.bed, BUILD.next, { switching: true });
    assert.deepEqual(
      lacking({
        '写明装一次要多久': statesDuration(told.said, installTimes(BUILD.next)),
        '请他确认，问他是否装': /确认|是否/.test(told.said),
        '说的时候设备一台也没动': !platform.fleet.touched(),
        '环境上显示的还是原来的版本': seenIn(await w.desk.list(), w.bed)?.builds.join() === BUILD.old,
      }),
      [],
      told.said,
    );
  });
});

test('S15-6 一套环境要轮流跑几个版本：换版本时他确认以后才装，装完设备上是新版本，装的是版本服务器上的那个版本', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    await w.desk.upgrade(w.bed, BUILD.next, { switching: true });
    assert.equal(platform.fleet.touched(), false, 'setup: 他确认之前设备没动');
    const done = await w.desk.upgrade(w.bed, BUILD.next, { switching: true, confirmed: true });
    assert.equal(done.isError, false, done.said);
    assert.deepEqual(Object.values(platform.fleet.builds()), [BUILD.next, BUILD.next], '装完以后被测设备上是新版本');
    assert.equal(sha256Of(platform.fleet.received('dut0')?.bytes ?? new Uint8Array()), platform.versions.stored(BUILD.next).entry.sha256, '装的是版本服务器上新版本的内容');
    assert.deepEqual(seenIn(await w.desk.list(), w.bed)?.builds, [BUILD.next], '环境上显示的是新版本');
  });
});

test('S15-6 一套环境要轮流跑几个版本：换回原来的版本时同样先说明要多久，说的是那个版本自己的时间，设备没动', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    assert.equal((await w.desk.upgrade(w.bed, BUILD.next, { switching: true, confirmed: true })).isError, false, 'setup: 先换到新版本');
    const before = platform.fleet.calls().length;
    const back = await w.desk.upgrade(w.bed, BUILD.old, { switching: true });
    assert.deepEqual(
      lacking({
        ['写明换回 ' + BUILD.old + ' 要多久']: statesDuration(back.said, installTimes(BUILD.old)),
        ['说的不是 ' + BUILD.next + ' 的时间']: !statesDuration(back.said, installTimes(BUILD.next)),
        '说的时候设备没动': platform.fleet.calls().length === before,
      }),
      [],
      back.said,
    );
  });
});
