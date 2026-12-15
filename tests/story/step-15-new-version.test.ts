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
  type Heard,
} from './support/knowledge.ts';
import { lacks } from './support/story-hub.ts';
import {
  COMPILED,
  SPEC,
  askWhichCasesChange,
  flowsOf,
  isSpecSource,
  openNoManualScene,
  openTwoLineScene,
  readNewVersion,
  readSkillText,
  readSpecSource,
  setUpSpecSource,
  type NoManualScene,
  type SweepItem,
  type Swept,
  type TwoLineScene,
} from './support/new-version.ts';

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
    const installed = await w.desk.install(w.bed, BUILD.next);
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
    assert.equal((await w.desk.install(w.bed, BUILD.next)).isError, false);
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
    const told = await platform.desk(x).install(w.bed, BUILD.next);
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
    const told = await platform.desk(x, { claiming: w.m }).install(w.bed, BUILD.next);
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
    const told = await platform.desk(m).install('bed-hold', BUILD.next);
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

// S15-3, the automation cases of the previous version. The goal: of the automation cases of the previous version, Circle lists the ones
// that must change because a command changed, and changes them. The part that is the Hub's is the list and what the model is told to
// do with it; the changing is the model's own work in Circle (a new compile of those cases against the new version, which step 13 tests).
// The Hub has no entry that checks or accepts "a case that was changed" as such: a changed case is handed in as the compile of that case.
// The tests below read what the model is told, the entry text of the maintenance sweep, as Circle reads it with get_nodes.

test('S15-3 上一版的自动化用例里，哪些因为命令变了要改：维护巡检的说明要 Circle 把受影响的用例按结论转述给他，被删的和被改的命令分开说', async () => {
  const skill = await readSkillText(member, 'maintenance-sweep');
  assert.deepEqual(
    lacks(skill, {
      '要 Circle 转述每条结论': /Relay each conclusion as it stands, removed and changed apart/,
      '说被删命令的用例': /command_removed` is blocking: the command was removed/,
      '说被改命令的用例': /command_changed` is advisory: the command remains and its definition differs/,
    }),
    [],
    'Circle 读到的维护巡检说明：\n' + skill,
  );
});

test('S15-3 上一版的自动化用例里，哪些因为命令变了要改，Circle 改好：命令被删的用例，说明要 Circle 改写或者停用', async () => {
  const skill = await readSkillText(member, 'maintenance-sweep');
  assert.match(skill, /command was removed[\s\S]{0,220}Rewrite the automated case to a replacement from the new version's command tree, or retire it and tell the member/, 'Circle 读到的维护巡检说明里，命令被删的用例没有写要改写或者停用：\n' + skill);
});

test('S15-3 上一版的自动化用例里，哪些因为命令变了要改，Circle 改好：命令被改的用例也要改，说明要 Circle 按新版本的命令定义把它们改好，不是只当提示看一眼', async () => {
  const skill = await readSkillText(member, 'maintenance-sweep');
  const changed = skill.split('\n').filter((line) => /command_changed/.test(line)).join('\n');
  assert.match(changed, /Rewrite it against those differences\. Do not stop after reading them/, '维护巡检说明里，命令被改的用例只是提示，没有写要 Circle 改好。Circle 读到的这一段：\n' + changed);
});

test('S15-3 上一版的自动化用例里，哪些因为命令变了要改，Circle 改好：要改的是上一版的自动化用例，说明要 Circle 找到这些用例对应的自动化用例并改好（用新版本重新编译）', async () => {
  const skill = await readSkillText(member, 'maintenance-sweep');
  assert.match(
    skill,
    /previous version's automated cases[\s\S]{0,700}Recompile those automated cases on the new version with case-compile/,
    '维护巡检说明没有提到要改的是上一版的自动化用例（说明共 ' + skill.length + ' 个字符，里面没有把上一版自动化用例和用新版本重新编译连在一起）',
  );
});

// What is left of the first half is the list itself, with the automation cases of the previous version in it. The scene is support/new-version.ts:
// two version lines on the build site, the old one seeded and holding three automation cases (one uses the command that is gone, one the command
// whose definition changed, one a command that did not change), the new one with its command tree only. The member asks the maintenance sweep over
// the two builds and reads the cases it names: the title and the automation number of each, and what changed in its command. The first assertion of
// each test is that the scene is as built (the Hub holds the three cases of the old build under their commands): a failure after that is the answer's.
let twoLines: Promise<TwoLineScene> | null = null;
const lines = (): Promise<TwoLineScene> => (twoLines ??= openTwoLineScene(cleanups, postgres));
let sweepOnce: Promise<Swept> | null = null;
const swept = async (): Promise<Swept> => {
  const scene = await lines();
  return (sweepOnce ??= askWhichCasesChange(scene));
};
const TWO_LINES = { timeout: 300_000 } as const;
/** The item of the answer that names a case: by its title or its automation number. */
const itemOfCase = (sweep: Swept, kase: { title: string; autoid: string }): SweepItem | undefined => sweep.items.find((item) => item.text.includes(kase.title) || item.text.includes(kase.autoid));
const namesCase = (sweep: Swept, kase: { title: string; autoid: string }): boolean => itemOfCase(sweep, kase) !== undefined || sweep.said.includes(kase.title) || sweep.said.includes(kase.autoid);
const answerOf = (sweep: Swept): string =>
  '成员看到的回答：\n' +
  sweep.asked.text +
  '\n（回答里列出的用例 ' + sweep.items.length + ' 条；Hub 里旧版本的用例视图按命令数到 ' + Object.values(sweep.casesUnder).reduce((sum, count) => sum + count, 0) + ' 个用例，版本差的视图给旧版本的命令附着了 ' + (sweep.attachedByTheDifference ?? '未知') + ' 个）';

test('S15-3 新旧版本的命令有变化：Hub 列出上一版的自动化用例里用到被删命令的那一条，写明它用的命令被删除了，说清是哪一条用例（标题和自动化编号）', TWO_LINES, async () => {
  const sweep = await swept();
  assert.deepEqual(sweep.sceneLacks, [], '场景没有准备好：旧版本的根里没有挂着这三个用例');
  const item = itemOfCase(sweep, COMPILED.removed);
  assert.deepEqual(
    lacks(item?.text ?? sweep.said, {
      '列出这条用例的标题': new RegExp(escaped(COMPILED.removed.title)),
      '列出这条用例的自动化编号': new RegExp(escaped(COMPILED.removed.autoid)),
      '写明它用的命令是被删除的': new RegExp(escaped(COMPILED.removed.command) + '[^\\n]{0,30}删除'),
    }),
    [],
    '被删命令 ' + COMPILED.removed.command + ' 下有一条上一版的自动化用例，回答没有把它列出来。' + answerOf(sweep),
  );
});

test('S15-3 新旧版本的命令有变化：Hub 列出上一版的自动化用例里用到被改命令的那一条，写明它用的命令被修改了，说清是哪一条用例（标题和自动化编号）', TWO_LINES, async () => {
  const sweep = await swept();
  assert.deepEqual(sweep.sceneLacks, [], '场景没有准备好：旧版本的根里没有挂着这三个用例');
  const item = itemOfCase(sweep, COMPILED.changed);
  assert.deepEqual(
    lacks(item?.text ?? sweep.said, {
      '列出这条用例的标题': new RegExp(escaped(COMPILED.changed.title)),
      '列出这条用例的自动化编号': new RegExp(escaped(COMPILED.changed.autoid)),
      '写明它用的命令是被修改的': new RegExp(escaped(COMPILED.changed.command) + '[^\\n]{0,30}修改'),
    }),
    [],
    '被改命令 ' + COMPILED.changed.command + ' 下有一条上一版的自动化用例，回答没有把它列出来。' + answerOf(sweep),
  );
});

test('S15-3 新旧版本的命令有变化：没用到被删、被改命令的用例不在名单里，被删命令的用例不会说成被改，被改命令的用例不会说成被删', TWO_LINES, async () => {
  const sweep = await swept();
  assert.deepEqual(sweep.sceneLacks, [], '场景没有准备好：旧版本的根里没有挂着这三个用例');
  // The list must name the two cases that do use them, or an empty list would pass for the case that does not.
  assert.ok(namesCase(sweep, COMPILED.removed) && namesCase(sweep, COMPILED.changed), '名单里没有用到被删、被改命令的那两条用例，没用到的那条不在名单里没有意义。' + answerOf(sweep));
  assert.ok(!namesCase(sweep, COMPILED.unchanged), '用的命令没有变的用例「' + COMPILED.unchanged.title + '」（' + COMPILED.unchanged.autoid + '）不该在名单里。' + answerOf(sweep));
  const removed = itemOfCase(sweep, COMPILED.removed)?.text ?? '';
  const changed = itemOfCase(sweep, COMPILED.changed)?.text ?? '';
  assert.doesNotMatch(removed, new RegExp(escaped(COMPILED.removed.command) + '[^\\n]{0,30}修改'), '被删命令的用例说成了被改');
  assert.doesNotMatch(changed, new RegExp(escaped(COMPILED.changed.command) + '[^\\n]{0,30}删除'), '被改命令的用例说成了被删');
});

// ------------------------------------------------------------------------------------------------------------------ S15-4

// S15-4. The document server does not have the manual of the new version yet. The answer says there is no manual and lets him choose:
// wait until the documents are published, or go on anyway. Going on means the development's spec document (and the SVN, and the like)
// is set up as a source of knowledge on knowledge-flow, hung on the knowledge tree of the new version, and then the compile starts.
// The first two tests ask the Hub for the new version of this file's scene (a command tree on the build site, no manual on the document
// server). The rest open a Hub of their own, with the spec document on the document server and the knowledge-flow workflow for the
// member (support/new-version.ts): he sets the document up as a source and reads what he and another member then have. The SVN is not in
// that scene; the spec document stands for "the spec documents, the SVN and the like". The source is personal: it is his, as a knowledge
// base built on knowledge-flow is kept by whoever builds it.

/** The facts the answer needs for the version that has no manual: that it has none, and for which version. */
const NO_MANUAL = /没有[^。\n]{0,12}手册|手册[^。\n]{0,12}(没有|找不到|不存在|未找到|还没)/;

test('S15-4 文档服务器上还没有新版本的手册：他要用新版本，回答说明新版本没有手册，写明是哪个版本', async () => {
  const told = await askVersion(member, { build: builds.newer });
  const version = '(' + escaped(builds.newer) + '|' + escaped(bed.site.LINE) + ')';
  assert.deepEqual(
    lacks(told.said, {
      '说明没有手册': NO_MANUAL,
      '说明是哪个版本没有手册（构建名或版本线和手册在同一句）': new RegExp(version + '[^。\\n]{0,60}手册|手册[^。\\n]{0,60}' + version),
    }),
    [],
    '这个版本在构建站上有命令树，文档服务器上没有手册。成员的 Circle 显示给他的回答：\n' + told.text,
  );
});

test('S15-4 文档服务器上还没有新版本的手册：回答让他选，等文档发布，或者强行继续', async () => {
  const told = await askVersion(member, { build: builds.newer });
  assert.deepEqual(
    lacks(told.said, {
      '说明他可以等文档发布': /等(待)?[^。\n，；]{0,20}(发布|上线|出来)/,
      '说明他可以强行继续': /强行继续|强行|不等[^。\n]{0,12}继续|仍(然|要)?继续/,
      '让他选（等，还是继续，由他定）': /等[^。\n]{0,30}(还是|或者|或)[^。\n]{0,30}继续|继续[^。\n]{0,30}(还是|或者|或)[^。\n]{0,30}等|请(他|你)?选择|二选一/,
    }),
    [],
    '成员的 Circle 显示给他的回答：\n' + told.text,
  );
});

let flowScene: Promise<NoManualScene> | null = null;
const noManual = (): Promise<NoManualScene> => (flowScene ??= openNoManualScene(cleanups, postgres));
let specSetUp: Promise<Heard> | null = null;
/** He goes on without the manual: the spec document is set up as his source of knowledge, once for the scene. */
const goesOn = async (): Promise<{ scene: NoManualScene; set: Heard }> => {
  const scene = await noManual();
  return { scene, set: await (specSetUp ??= setUpSpecSource(scene, scene.he)) };
};
const FLOW_SCENE = { timeout: 240_000 } as const;

test('S15-4 强行继续：他把研发的 spec 文档设成 knowledge-flow 的知识库源，Hub 受理，这个源出现在他自己的知识库里', FLOW_SCENE, async () => {
  const { scene, set } = await goesOn();
  assert.equal(set.isError, false, '他把 spec 文档设成知识库源，Hub 不受理：\n' + set.said);
  const flows = await flowsOf(scene, scene.he);
  assert.ok(
    flows.some(isSpecSource),
    '设好以后，他自己列自己的知识库，没有这个源。他列出的：' + (flows.map((flow) => flow.uri).join('、') || '一个也没有') + '。Hub 对设源的回答：\n' + set.text,
  );
});

test('S15-4 强行继续：这个源是他自己的，别的成员的知识库里没有它，也读不到它', FLOW_SCENE, async () => {
  const { scene, set } = await goesOn();
  assert.ok((await flowsOf(scene, scene.he)).some(isSpecSource), '准备：他自己要先有这个源，别人读不读得到才有意义。Hub 对设源的回答：\n' + set.text);
  const theirs = await flowsOf(scene, scene.other);
  assert.deepEqual(theirs.filter(isSpecSource), [], '别的成员的知识库里列出了他的源');
  const read = await readSpecSource(scene, scene.other);
  assert.equal(read.ok, false, '别的成员读到了他的源：\n' + read.text);
});

test('S15-4 强行继续：源挂到新版本的知识树上，他再编译时读到的新版本知识里有这份 spec 文档的内容', FLOW_SCENE, async () => {
  const { scene, set } = await goesOn();
  const read = await readNewVersion(scene.he, scene);
  assert.equal(read.asked.isError, false, '设好源以后，他要用新版本，Hub 不该因为没有手册拦下他：\n' + read.asked.said);
  assert.ok(read.said.includes(SPEC.text), '新版本的知识树里没有他设的 spec 文档的内容（' + SPEC.text + '）。Hub 对设源的回答：\n' + set.text);
});

test('S15-4 强行继续：他设的源只挂在他自己用的新版本知识里，别的成员读到的新版本知识里没有这份 spec 文档的内容', FLOW_SCENE, async () => {
  const { scene, set } = await goesOn();
  const mine = await readNewVersion(scene.he, scene);
  assert.ok(mine.said.includes(SPEC.text), '准备：他自己读到的新版本知识里要有 spec 文档的内容，别人读不读得到才有意义。Hub 对设源的回答：\n' + set.text);
  const theirs = await readNewVersion(scene.other, scene);
  assert.ok(!theirs.said.includes(SPEC.text), '别的成员读到的新版本知识里有他的 spec 文档的内容');
});

// ------------------------------------------------------------------------------------------------------------------ S15-5

// The goal: installing the new version on a device fails. The answer says at which step it failed, and the device is left in a state it
// can be recovered from (a physical environment). The next tests make a synthetic device fail at one step of the install and go through
// the component (bed/upgrade); they check what the member is told and what was done to the devices.

test('S15-5 设备装新版本失败：说明失败在哪台设备、哪一步（写入镜像时失败）', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    platform.fleet.failAt('dut0', 'apply_image', 'synthetic write error');
    const told = await w.desk.install(w.bed, BUILD.next);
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
    const told = await w.desk.install(w.bed, BUILD.next);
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
    assert.equal((await w.desk.install(w.bed, BUILD.next)).isError, true);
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
    const told = await w.desk.install(w.bed, BUILD.next);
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
    assert.equal((await w.desk.install(w.bed, BUILD.next)).isError, true);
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
    assert.equal((await w.desk.install(w.bed, BUILD.next, { switching: true })).isError, false, 'setup: 先换到新版本');
    assert.deepEqual(Object.values(platform.fleet.builds()), [BUILD.next, BUILD.next], 'setup: 设备上已经是新版本');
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


// ------------------------------------------------------------------------------------------------------------------ S09-3, S15-2, S15-5, S15-6 once more: what he is asked, what he is told

// The page names the installs Circle does by itself (the environment is free but its devices carry another build: S09-3; the new
// version on the devices of the environment he holds: S15-2; both "自动处理") and the one that waits for his decision (one environment
// that runs several versions in turn, and the version is switched: S15-6, "要他定"). In all three he is told how long the install takes
// before it starts, and when it fails he is told at which step (S15-5, "要等别人": where it is stuck, whom to ask, how far it got).
// What the tool tells a client about asking the person is part of its entry: a tool that says every call is put to the person
// (circle/requiresUserInteraction) asks him before Circle installs by itself, and a tool whose confirmation is only an argument of
// the call lets the model decide for him. The tests below read the tool as the component lists it, and make the calls the model makes.

/** The tool Circle installs a version with, as the component lists it. */
async function upgradeTool(platform: PlatformScene, desk: ReturnType<PlatformScene['desk']>) {
  const tools = await desk.tools();
  const found = tools.find((tool) => tool.name === 'bed/upgrade');
  assert.notEqual(found, undefined, 'setup: 组件列出的工具有 bed/upgrade：' + tools.map((tool) => tool.name).join('、'));
  assert.equal(platform.fleet.touched(), false, 'setup: 读工具的列表不动设备');
  return found!;
}

test('S15-2 设备上要装新版本，Circle 自己装，不问他：装版本的工具没有要求 Circle 每次调用都先问使用者；装之前只告诉他要多久，Circle 接着自己装完（同第 09 步环境空着但设备上装的不是要测的版本）', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    const tool = await upgradeTool(platform, w.desk);
    const installed = await w.desk.install(w.bed, BUILD.next);
    assert.equal(installed.isError, false, '对照：Circle 用两次调用（先问要多久，再装）就把新版本装完了：\n' + installed.said);
    assert.equal(tool.asksPerson, false, '装版本的工具标明每次调用都要先问使用者（' + tool.name + '）：' + tool.description);
  });
});

// "Circle 占用环境以后自己装，先说要多久。（自动处理）" The install Circle does by itself is not his to confirm: a client that puts the
// confirmation argument to the person would ask him. So the first answer names the plan of this install, and the call that brings the
// plan back installs, with no confirmation written. What he was not told about is not installed on a plan either.
test('S15-2 设备上要装新版本，Circle 自己装，不问他：告诉他要多久以后，第二次调用不写确认，只带第一次回答给的安装计划，就装完了；带的不是这一次的计划不装', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    const first = await w.desk.upgrade(w.bed, BUILD.next);
    const plan = first.data.plan;
    assert.deepEqual(
      lacking({
        '第一次回答写明要多久': statesDuration(first.said, installTimes(BUILD.next)),
        '第一次回答给出这次安装的计划': typeof plan === 'string' && plan !== '',
        '说的时候设备一台也没动': !platform.fleet.touched(),
      }),
      [],
      first.said,
    );
    const wrong = await w.desk.upgrade(w.bed, BUILD.next, { plan: 'f'.repeat(16) });
    assert.equal(platform.fleet.touched(), false, '带的不是这一次的安装计划，设备不该动：\n' + wrong.said);
    const done = await w.desk.upgrade(w.bed, BUILD.next, { plan: String(plan) });
    assert.equal(done.isError, false, done.said);
    assert.deepEqual(Object.values(platform.fleet.builds()), [BUILD.next, BUILD.next], '没有写确认，带上安装计划就装完了：\n' + done.said);
    assert.deepEqual(seenIn(await w.desk.list(), w.bed)?.builds, [BUILD.next], '环境上显示的是新版本');
  });
});

test('S15-2 装之前先说要多久，带上安装计划也绕不过去：第一次调用就带着一个安装计划（还没有告诉他要多久），不装，回答先写明要多久，设备一台也没动', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    const early = await w.desk.upgrade(w.bed, BUILD.next, { plan: 'f'.repeat(16) });
    assert.deepEqual(
      lacking({ '设备一台也没动': !platform.fleet.touched(), '回答写明装一次要多久': statesDuration(early.said, installTimes(BUILD.next)) }),
      [],
      '没有告诉他要多久，调用里就带了安装计划：\n' + early.said + '\n对设备做过的步骤：' + platform.fleet.calls().join('、'),
    );
  });
});

// "一套环境要轮流跑几个版本。…要换版本时，先说明装版本要多久。（要他定）" The switch is his to decide, so the plan that carries an
// install Circle does by itself does not carry a switch; and a second build on an environment that was just put on another one is a
// switch whether or not the call says so.
test('S15-6 一套环境要轮流跑几个版本，换版本要他定：只带安装计划、不写确认，不装，回答请他确认，设备一台也没动', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    const plain = await w.desk.upgrade(w.bed, BUILD.next);
    assert.equal(typeof plain.data.plan, 'string', '对照：不是换版本的安装，第一次回答给出安装计划：\n' + plain.said);
    const only = await w.desk.upgrade(w.bed, BUILD.next, { switching: true, plan: String(plain.data.plan) });
    assert.deepEqual(
      lacking({ '设备一台也没动': !platform.fleet.touched(), '回答请他确认，问他是否装': /确认|是否/.test(only.said), '回答没有给不经他确认就能装的安装计划': only.data.plan === undefined }),
      [],
      only.said,
    );
  });
});

test('S15-6 一套环境要轮流跑几个版本，换版本要他定：这次占用里已经装过一个版本，再装另一个版本，调用里不写这是换版本，也要他确认以后才装', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    const first = await w.desk.upgrade(w.bed, BUILD.next);
    assert.equal((await w.desk.upgrade(w.bed, BUILD.next, { plan: String(first.data.plan) })).isError, false, 'setup: 要测的版本由 Circle 自己装上了');
    assert.deepEqual(Object.values(platform.fleet.builds()), [BUILD.next, BUILD.next], 'setup: 设备上已经是新版本');
    const before = platform.fleet.calls().length;
    const back = await w.desk.upgrade(w.bed, BUILD.old);
    const tried = await w.desk.upgrade(w.bed, BUILD.old, { plan: String(first.data.plan) });
    assert.deepEqual(
      lacking({
        ['写明换回 ' + BUILD.old + ' 要多久']: statesDuration(back.said, installTimes(BUILD.old)),
        '请他确认，问他是否装': /确认|是否/.test(back.said),
        '回答没有给不经他确认就能装的安装计划': back.data.plan === undefined,
        '只带安装计划时设备没动': platform.fleet.calls().length === before,
      }),
      [],
      back.said + '\n' + tried.said,
    );
    await w.desk.upgrade(w.bed, BUILD.old);
    const done = await w.desk.upgrade(w.bed, BUILD.old, { confirmed: true });
    assert.equal(done.isError, false, done.said);
    assert.deepEqual(Object.values(platform.fleet.builds()), [BUILD.old, BUILD.old], '他确认以后才换回去');
  });
});

test('S15-2 装之前先说要多久，写上确认也绕不过去：第一次调用就写上确认（还没有告诉他要多久），不装，回答先写明要多久，设备一台也没动', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const control = await heldWithOldBuild(platform);
    const first = await control.desk.upgrade(control.bed, BUILD.next);
    assert.equal(statesDuration(first.said, installTimes(BUILD.next)), true, '对照：不写确认，第一次回答写明要多久：\n' + first.said);
    assert.equal(platform.fleet.touched(), false, '对照：说的时候设备一台也没动');
  });
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    const told = await w.desk.upgrade(w.bed, BUILD.next, { confirmed: true });
    assert.deepEqual(
      lacking({ '设备一台也没动': !platform.fleet.touched(), '回答写明装一次要多久': statesDuration(told.said, installTimes(BUILD.next)) }),
      [],
      '没有告诉他要多久，调用里就写上了确认：\n' + told.said + '\n对设备做过的步骤：' + platform.fleet.calls().join('、'),
    );
  });
});

test('S15-6 一套环境要轮流跑几个版本，换版本要他定：第一次调用就写上确认（他还没有听到要多久、没有定），不装，回答先写明要多久，设备一台也没动', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const control = await heldWithOldBuild(platform);
    const first = await control.desk.upgrade(control.bed, BUILD.next, { switching: true });
    assert.equal(statesDuration(first.said, installTimes(BUILD.next)) && !platform.fleet.touched(), true, '对照：不写确认，第一次回答写明要多久，设备一台也没动：\n' + first.said);
    assert.equal((await control.desk.upgrade(control.bed, BUILD.next, { switching: true, confirmed: true })).isError, false, '对照：他听到要多久、确认以后，装得上');
  });
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    const told = await w.desk.upgrade(w.bed, BUILD.next, { switching: true, confirmed: true });
    assert.deepEqual(
      lacking({
        '设备一台也没动': !platform.fleet.touched(),
        '回答写明装一次要多久': statesDuration(told.said, installTimes(BUILD.next)),
        '环境上显示的还是原来的版本': seenIn(await w.desk.list(), w.bed)?.builds.join() === BUILD.old,
      }),
      [],
      '他还没有听到要多久，调用里就写上了确认：\n' + told.said + '\n对设备做过的步骤：' + platform.fleet.calls().join('、'),
    );
  });
});

test('S15-6 一套环境要轮流跑几个版本，换版本要他定：确认是他自己的决定，不是模型自己在参数里写一个就算：装版本的工具要求 Circle 让使用者决定这次调用，或者让使用者决定写确认的那个参数', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    const tool = await upgradeTool(platform, w.desk);
    const first = await w.desk.upgrade(w.bed, BUILD.next, { switching: true });
    assert.equal(/确认|是否/.test(first.said), true, '对照：换版本的第一次回答请他确认：\n' + first.said);
    assert.deepEqual(
      lacking({ '标明这次调用要先问使用者，或者标明确认的参数（confirmed）要由使用者给': tool.asksPerson || tool.confirmationArguments.includes('confirmed') }),
      [],
      '装版本的工具给 Circle 的标注：' + JSON.stringify({ asksPerson: tool.asksPerson, confirmationArguments: tool.confirmationArguments }),
    );
  });
});

test('S15-5 设备装新版本失败，要等别人：回答写明要找谁（这套环境的主人，或者管理员）', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    platform.fleet.failAt('dut0', 'apply_image', 'synthetic write error');
    const told = await w.desk.install(w.bed, BUILD.next);
    assert.equal(told.isError, true, '装失败，回答是失败：\n' + told.said);
    assert.deepEqual(
      lacking({ ['写明失败的设备 dut0 和这一步 apply_image']: told.text.includes('dut0') && told.text.includes('apply_image') }),
      [],
      '对照：回答写明卡在哪里：\n' + told.text,
    );
    assert.equal(told.text.includes(w.a.name) || told.text.includes('管理员'), true, '回答没有写明要找谁（这套环境的主人 ' + w.a.name + '，或者管理员）：\n' + told.text);
  });
});

test('S15-5 要装的版本在版本服务器上没有：说明装不了是因为版本服务器上没有这个版本，设备一台也没动，环境上显示的还是原来的版本', PLATFORM, async () => {
  await withPlatform(async (platform) => {
    const control = await heldWithOldBuild(platform);
    assert.equal((await control.desk.install(control.bed, BUILD.next)).isError, false, '对照：版本服务器上有的版本，装得上');
  });
  await withPlatform(async (platform) => {
    const w = await heldWithOldBuild(platform);
    const told = await w.desk.install(w.bed, 'Rel_NOPE_9');
    assert.equal(told.isError, true, '要的版本不存在，回答是失败：\n' + told.said);
    assert.deepEqual(
      lacking({
        '写明是哪个版本（Rel_NOPE_9）': told.text.includes('Rel_NOPE_9'),
        '写明是版本服务器上没有它': told.text.includes('版本服务器'),
        '设备一台也没动': !platform.fleet.touched(),
        '环境上显示的还是原来的版本': seenIn(await w.desk.list(), w.bed)?.builds.join() === BUILD.old,
      }),
      [],
      told.said,
    );
  });
});
