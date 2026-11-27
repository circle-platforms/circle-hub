// Step 15, a new version of the product is out and he says "compile again with the new version": what the Hub tells Circle about
// the commands that changed from the old version to the new one, the booking of an environment for a version, and the parts of the
// goal that wait for a design (installing a version on the devices, a version without a manual).
// Written from the owner's target page, not from the code, and only through the doors a member's Circle has (the MCP tools).
//
// A test whose name ends with （今天已有） describes what the Hub does today and must keep doing; the other tests describe the
// goal and fail until it is built; a test.todo waits for a design that is not settled, and says for which one.
// S15-1 (the manual and command tree of a new version are read straight from the connected platforms, no sync) is one effect with
// S08-2 and S09-9, which the owner has now decided how to build (the knowledge base is a cache): its tests, with the story of
// a version nobody synced, are in step-08-questions.test.ts. The test of S15-1 below is the half that exists today.
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-15-new-version.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import type { Bed } from '../acceptance/support/hub.ts';
import type { McpClient } from '../acceptance/support/mcp.ts';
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

// S15-2, 等版本服务器组件和自动化环境管理组件的设计定下来. The goal: the devices of the environment he holds have another version
// than the new one; Circle installs the new version itself once it holds the environment, and says first how long that takes;
// as in step 09 the automation-environment component calls the version server component to upgrade the devices. The test will
// hold an environment whose devices show the old build, ask for the new one, and check that the answer says the devices need an
// upgrade and how long it takes before anything is installed, that the install runs through the environment component and the
// version server component (the version server serves the XML and the downloads), and that afterwards the devices show the new build.
// Today the workflow that installs a version on the devices (bed-install) exists and is assigned to nobody.
test.todo('S15-2 设备上要装新版本：Circle 占用环境以后自己装，先说要多久，由自动化环境组件调用版本服务器升级（等版本服务器组件和自动化环境管理组件的设计定下来）');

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

// S15-5, 等版本服务器组件和自动化环境管理组件的设计定下来. The goal: installing the new version on a device fails. The answer
// says at which step it failed, and the device is left in a state it can be recovered from (a physical environment). The test
// will make the version server give a broken image for one device, run the install, and check that the answer names the step
// (fetching the image, writing it, the first start) and the device, that the device keeps the version it had or is marked as
// needing recovery with the way to recover it, and that no other device of the environment was touched. Today a failed install is
// explained by the model reading the log; the Hub puts nothing back, and the old version is installed again by installing again.
test.todo('S15-5 设备装新版本失败：说明失败在哪一步，设备保持在能恢复的状态（等版本服务器组件和自动化环境管理组件的设计定下来）');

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

// S15-6, 等版本服务器组件和自动化环境管理组件的设计定下来. The goal: one environment runs several versions in turn; when he
// holds it he says which version he wants, and when he switches versions Circle first says how long installing that version
// takes and only then installs. The test will hold an environment for one build, ask for a second build on the same environment,
// check that the answer asks him before anything is installed and names the time it takes, and that answering yes installs the
// second build through the version server component. Today the booking takes the version he writes (the test above), a switch
// installs without asking and without saying how long it takes.
test.todo('S15-6 一套环境要轮流跑几个版本：占用时说要哪个版本，换版本时先说明装版本要多久（等版本服务器组件和自动化环境管理组件的设计定下来）');
