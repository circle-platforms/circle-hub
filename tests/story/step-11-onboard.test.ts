// Story step 11, "Circle 完成初始化，并占用这套环境": the Hub's side of onboarding a test environment and taking it into use.
// Written from the owner's target page, not from the code, and only through the doors a member's Circle and the administrator
// have today (support/s10-11.ts is the one place that knows them). Every test name starts with its case number; the tests of a
// case are in the order of the target.
//
//   S11-1   the environment is checked before a compile starts (live tests through the Hub for the three points of the target,
//           and the nine rules of the checks the reference system makes, through the automation environment component)
//   S11-2   the program for device verification is already installed on a ready-made environment
//   S11-3   somebody else's system also runs on that environment
//   S11-4   the jump host cannot be logged in to                      Circle's side, not written here
//   S11-5   the jump host works, one device cannot be reached         Circle's side, not written here
//   S11-6   what is read from the devices differs from what is asked
//   S11-7   the devices hold configuration left from before
//   S11-8   risky commands follow Circle's approval setting            Circle's side, not written here
//   S11-9   the passwords of the jump host and the devices             Circle's side, not written here
//   S11-10  the onboarding broke off halfway                            (through the component: the progress it keeps for the environment)
//   S11-11  the jump host has no Internet: copy the program with scp   (the text given to the model)
//   S11-12  whose the environment is when the onboarding is done       (the member registers it through the component, the Hub binds it)
//   S11-13  the environment is not his, or somebody holds it           (live tests)
//
// The automation environment component (packs/system/automation-platform) is an MCP server of its own whose tools have names that
// start with bed/. A member's Circle reads the jump host and the devices with its own terminal and hands what it read to the
// component: it registers the environment under his name, asks for the check of it and, when he has agreed, for the clearing.
// support/platform-precheck.ts is the one place that knows its tools. S11-1's rules and S11-2, 3, 6, 7 and 12 go through it; the
// devices behind it are a stand-in that counts what it is asked and what is changed on it, so "nothing was changed" is read off
// the stand-in. S11-11 reads the compile skill as the member's model does, through get_nodes.
//
// A test whose name ends with （今天已有） describes what the Hub does today and must keep doing; the others describe the goal
// and fail until it is built. A fact the goal names is asserted by the words the goal uses; a failing test lists every missing
// fact at once.
//
// What stands for "starting to compile" is the install of a build on a whole booked environment: after an accepted submission
// the Hub checks every device and only then sends (see support/s10-11.ts). The gateway that stands for the devices counts what it
// is asked, so "nothing was started" is read off the gateway, not off a word of the answer.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-11-onboard.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import {
  DEVICES,
  PEERS_LINE,
  WHOLE_BED,
  acquire,
  askDevice,
  declareDeviceBed,
  declareProgramBed,
  forceRelease,
  lackingOwnerAndHolder,
  leaseRows,
  lendBed,
  memberOf,
  openDeviceWorld,
  readDevice,
  register,
  release,
  search,
  shareBed,
  startInstall,
  type DeviceWorld,
  type InstallAttempt,
  type Told,
} from './support/s10-11.ts';
import {
  BUILD,
  CHECKS_THROUGH,
  CLEARS_THROUGH,
  ITEM,
  KIND,
  LAYER,
  LEVELS,
  REPAIRABLE,
  acquireBed,
  askOnboarding,
  casesOf,
  checkToldToChange,
  differenceFields,
  differencesOf,
  inventoryOf,
  itemsOf,
  listBeds,
  matchBeds,
  noteOnboardingStep,
  person,
  precheckBed,
  readPackText,
  readyOf,
  recheckBed,
  registerBed,
  restartOnboarding,
  screenLevels,
  toBeCleared,
  withOnboarding,
  withPlatform,
  type CaseNeed,
  type Devices,
  type Heard,
  type Item,
  type Platform,
} from './support/platform-precheck.ts';
import { openLab, type Lab } from './support/environments.ts';
import { NOT_HIS, attemptToTake, hostedMember, inventoryOf as hostedInventory, leaseOwnersOf, openHosted, stepsOf, type NotHis, type Takeover } from './support/hosted-component.ts';
import { seenIn } from './support/platform-beds.ts';
import { lacks } from './support/story-hub.ts';

/** A hang is caught by the test's own timeout: a scene is a Hub of its own database with devices behind a loopback gateway. */
const SLOW = { timeout: 300_000 } as const;
/** A scene on the automation platform is in this process and takes no time: a hang is caught here. */
const QUICK = { timeout: 60_000 } as const;

let dw: DeviceWorld;
before(async () => {
  dw = await openDeviceWorld();
}, { timeout: 600_000 });
after(async () => {
  await dw?.close();
});

/** The facts a check names that did not hold, by name (an empty list when they all hold). */
const lacking = (facts: Record<string, boolean>): string[] => Object.entries(facts).filter(([, held]) => !held).map(([fact]) => fact);
/** The pieces of a text a person reads one after the other: lines, and what the Hub joins with "；" or ends with "。". */
const segments = (said: string): string[] => said.split(/[\n；。]/).map((piece) => piece.trim()).filter((piece) => piece !== '');
/** Whether the text says something about one device in the words of one item: the device and the item in the same piece. */
const states = (said: string, device: string, item: RegExp): boolean => segments(said).some((piece) => piece.includes(device) && item.test(piece));

const [DUT0, , CLIENT0] = DEVICES.map((device) => device.name) as [string, string, string];
/** The command line a member asks a device about. */
const ASKED_LINE = 'widget set demo';
/** How the goal names the two items of a device the Hub reads: the version it shows and the addresses it has. */
const VERSION = /版本/;
const ADDRESS = /接口|地址/;

// ---------------------------------------------------------------------------------------------------------------- S11-1
// Target: before a compile starts, the environment is checked item by item, as the reference system does. The problems found
// are listed at once, each with its device and its item, and the compile starts after they are fixed. Three points, a test each:
// one, all the problems at once, not the first one only; two, every problem says which device and which item; three, nothing
// starts while a problem stands, and once it is fixed the same compile goes on without starting over.
// Today: the Hub checks the devices when it is about to put work on them (not before the compile), in stages: what the gateway
// reports about the whole environment first, then each device (its version, its addresses, what it still holds). A problem of
// the first stage ends the check, so the devices are not read and their problems are not told. The problems of the second stage
// are told together, device by device. What is not sent is not sent, and handing the same claim in again after the fix goes on.

interface Wrong {
  /** The first device shows another version (read when the environment is booked). */
  version?: boolean;
  /** The client shows an address the inventory does not have. */
  addresses?: boolean;
  /** The gateway sees fewer devices than the environment has: a problem of the whole environment, not of one device. */
  seats?: boolean;
}

/** A member books a whole environment whose devices are wrong in these ways, starts the install on it and asks until it has been checked. */
async function precheckScene(tag: string, wrong: Wrong) {
  const rig = await declareDeviceBed(dw, tag);
  const member = await memberOf(dw, 'synthetic-member-' + tag);
  await lendBed(dw, rig, member);
  const circle = await dw.world.mcp(member);
  if (wrong.version) rig.gateway.behavior.version[DUT0] = 'Rel_OTHER_1';
  const booked = await acquire(circle, rig.inventory, rig.bed, WHOLE_BED);
  assert.equal(booked.isError, false, 'setup: the member books the whole environment:\n' + booked.said);
  if (wrong.addresses) rig.gateway.behavior.addresses[CLIENT0] = ['192.0.2.200/26'];
  if (wrong.seats) rig.gateway.behavior.seats = 1;
  const install: InstallAttempt = await startInstall(dw, circle, rig, booked.run!);
  assert.notEqual(install.run, null, 'setup: the Hub starts the run:\n' + install.started.said);
  await install.submit();
  await install.settle();
  // The member hands the same claim in again and reads what the Hub says now about the check that has ended.
  const answered: Told = await install.submit();
  await install.settle();
  return { rig, member, install, answered };
}

test('S11-1 正式编译之前做环境预检查：几个问题同时存在（网关只看到一部分设备，一台设备的版本不对，另一台设备的地址对不上），发现的问题一次全部列出来，不是遇到第一个就停', SLOW, async () => {
  const s = await precheckScene('precheck-all', { version: true, addresses: true, seats: true });
  assert.deepEqual(
    lacking({
      [DUT0 + ' 的版本不对，列出来了']: states(s.answered.notes, DUT0, VERSION),
      [CLIENT0 + ' 的接口地址对不上，列出来了']: states(s.answered.notes, CLIENT0, ADDRESS),
    }),
    [],
    '三个问题同时存在，成员读到的回答只列出了其中一部分（先遇到的那个）。Hub 对上机的说明：\n' + s.answered.notes,
  );
});

test('S11-1 发现的每个问题都写明是哪台设备、哪一项（今天已有）', SLOW, async () => {
  const s = await precheckScene('precheck-two', { version: true, addresses: true });
  assert.deepEqual(
    lacking({
      [DUT0 + '：版本']: states(s.answered.notes, DUT0, VERSION),
      [CLIENT0 + '：接口地址']: states(s.answered.notes, CLIENT0, ADDRESS),
    }),
    [],
    'Hub 对上机的说明：\n' + s.answered.notes,
  );
});

test('S11-1 问题没解决之前不开始上机，解决以后同一次编译接着做：不用重新预订，也不用重新开始（今天已有）', SLOW, async () => {
  const s = await precheckScene('precheck-fix', { version: true, addresses: true, seats: true });
  assert.equal(s.rig.gateway.sent(), 0, '问题还在：设备上什么也没有发（成员交了两次，Hub 查了两次）');
  // The problems are fixed on the environment; the member hands the very same claim in again, with nothing started over.
  const behavior = s.rig.gateway.behavior;
  behavior.seats = DEVICES.length;
  behavior.version = {};
  behavior.addresses = {};
  const again = await s.install.submit();
  await s.install.settle();
  assert.equal(s.rig.gateway.sent(), 1, '问题解决以后，同一份提交原样再交一次，就把工作发到设备上了。Hub 对上机的说明：\n' + again.notes);
  const held = (await leaseRows(dw, s.rig)).filter((row) => row.holder === s.member.user.name);
  assert.equal(held.length, DEVICES.length, '他的预订一直在，没有重新预订');
});

test('S11-1 开始之前缺的东西一次点名：环境清单和装构建档案都没有发布，回答把两份都点名，不是只说第一份（今天已有）', SLOW, async () => {
  const rig = await declareDeviceBed(dw, 'precheck-documents');
  const member = await memberOf(dw, 'synthetic-member-precheck-documents');
  await lendBed(dw, rig, member);
  const circle = await dw.world.mcp(member);
  const booked = await acquire(circle, rig.inventory, rig.bed, WHOLE_BED);
  assert.equal(booked.isError, false, 'setup: the member books the whole environment:\n' + booked.said);
  const attempt = await startInstall(dw, circle, rig, booked.run!, { inventory: 'story-unpublished-inventory', profile: 'story-unpublished-profile' });
  assert.equal(attempt.started.isError, true, '没有发布的文档，运行不开始：\n' + attempt.started.said);
  assert.deepEqual(
    lacking({
      '点名没有发布的环境清单': attempt.started.said.includes('story-unpublished-inventory'),
      '点名没有发布的装构建档案': attempt.started.said.includes('story-unpublished-profile'),
    }),
    [],
    '成员看到的回答：\n' + attempt.started.said,
  );
});

// The nine rules of the reference system's checks (precheck-items-1127.md, part four "这套预检的规矩"). The automation environment
// component (packs/system/automation-platform) is built to follow them; each rule is tested through its tool bed/precheck, on an
// environment built to break it. What a member's Circle read of the jump host goes in the call; the devices behind the component
// are the stand-in of support/platform-precheck.ts, which counts what it is asked and what is changed on it.

/** The identity of the gateway's rules that the Hub's workflows need, and another one. */
const NEEDED = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
/** What Circle read of a jump host that is in order, and of one it knows only the address of. */
const JUMP_OK = { host: '192.0.2.50', user: 'synthetic-runner', keyName: 'SYNTHETIC_JUMP_KEY', hostKeyConfirmed: true };
const JUMP_BARE = { host: '192.0.2.50' };
const DUT1 = DEVICES[1]!.name;
/** The words of an error that a person must never read: free text, a path and something that looks like a secret. */
const LEAK = { text: '合成异常的自由文字：钥匙文件打不开', path: '/srv/story/keys/runner.pem', secret: 'synthetic-secret-7f3a91c2d4e5' } as const;
const leakyError = (): Error => new Error(LEAK.text + '（' + LEAK.path + '，口令 ' + LEAK.secret + '）');
/** The words of such an error that a text carries. */
const leaked = (said: string): string[] => Object.values(LEAK).filter((word) => said.includes(word));

/** A member of the platform registers his environment (what Circle read of its devices) and is its owner. */
async function ownerWithBed(platform: Platform, tag: string, options: Parameters<typeof inventoryOf>[1] = {}) {
  const owner = person('synthetic-owner');
  const door = platform.door(owner);
  const bed = 'story-bed-' + tag;
  const registered = await registerBed(door, inventoryOf(bed, options), { identity: NEEDED });
  assert.equal(registered.isError, false, 'setup: the member registers his environment:\n' + registered.said);
  return { owner, door, bed };
}

/** Breaks the devices in every way the check can find: three repairable items fail, no result channel answers, devices hold old configuration. */
function breakDevices(devices: Devices): void {
  devices.inOrder.framework_mirror = false;
  devices.inOrder.framework_projection = false;
  devices.inOrder.excel_contract = false;
  devices.channel = 'none';
  devices.leftOver = { [DUT0]: ['acl temp_11', 'route static 192.0.2.128/26'], [CLIENT0]: ['alias story_demo'] };
}

/** What a check says, item by item, with nothing else: two checks that say the same thing give the same summary. */
const summary = (heard: Heard): string[] => itemsOf(heard).map((item) => [item.name, item.level, item.device ?? '', item.evidence].join('|'));
/** The items of an answer that are not in order. */
const notInOrder = (heard: Heard): Item[] => itemsOf(heard).filter((item) => item.level !== '正常');
const itemOf = (heard: Heard, key: string): Item | undefined => itemsOf(heard).find((item) => item.key === key);
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "1. The precheck is read-only: it does not write, sync, deploy or clean. Repair is a separate step."
// A check changes nothing on the environment: no repair, no clearing, nothing registered differently. Fixing is a separate step.
test('S11-1 规矩 1，预检只读：不写盘，不同步，不部署，不清理：预检查完，环境的登记和设备上的东西都原样不动', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'read-only');
    breakDevices(platform.devices);
    const heldBefore = JSON.stringify(platform.devices.leftOver);
    const before = { registered: await platform.route(bed), listed: (await listBeds(door)).data };
    const first = await precheckBed(door, bed, { jumpHost: JUMP_BARE });
    const second = await precheckBed(door, bed, { jumpHost: JUMP_BARE });
    assert.ok(notInOrder(first).length > 0, 'setup: the check finds the problems of the scene:\n' + first.said);
    assert.deepEqual(platform.devices.changes(), [], '预检查动了设备：\n' + platform.devices.changes().join('\n'));
    assert.equal(JSON.stringify(platform.devices.leftOver), heldBefore, '设备上留下的东西被清掉了');
    assert.deepEqual({ registered: await platform.route(bed), listed: (await listBeds(door)).data }, before, '预检查之后，环境的登记变了');
    assert.deepEqual(summary(second), summary(first), '同一份检查再做一次，结果不一样：第一次动过东西');
  });
});

test('S11-1 规矩 1，修复是另一步：预检查只指出能自动修的问题，不动手；要修另外叫修复这一步，修好以后再查才是好的', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'repair-is-a-step');
    breakDevices(platform.devices);
    const broken: string[] = [ITEM.mirror, ITEM.projection, ITEM.contract];
    const stillBroken = (heard: Heard) => notInOrder(heard).filter((item) => broken.includes(item.key)).map((item) => item.key).sort();
    const checked = await precheckBed(door, bed, { jumpHost: JUMP_OK });
    assert.deepEqual(stillBroken(checked), [...broken].sort(), 'setup: the check names the three items that are not in order:\n' + checked.said);
    assert.deepEqual(platform.devices.changes(), [], '预检查自己动手修了：\n' + platform.devices.changes().join('\n'));
    const repaired = await precheckBed(door, bed, { jumpHost: JUMP_OK, repair: true });
    assert.deepEqual([...platform.devices.changes()].sort(), broken.map((key) => 'repair ' + key).sort(), '修复这一步只修了出问题的那几项，别的什么也没动');
    assert.deepEqual(stillBroken(repaired), [], '修复以后，那几项是好的：\n' + repaired.said);
    assert.deepEqual(stillBroken(await precheckBed(door, bed, { jumpHost: JUMP_OK })), [], '修复以后再查一次，那几项还是好的');
  });
});

// "2. Name everything that is missing before the start, so the person does not hit it halfway."
// Every missing thing of the environment is named in the one answer before the compile starts: the first problem does not end the check.
test('S11-1 规矩 2，在开始之前把缺的东西一次点名，不让人走到中途才撞上：几样同时缺，一次检查全部点到名', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'all-at-once', { unreachable: [DUT1] });
    breakDevices(platform.devices);
    const checked = await precheckBed(door, bed, { jumpHost: JUMP_BARE });
    assert.deepEqual(
      lacks(checked.text, {
        跳板机的凭据: /跳板机/,
        自动化框架源码镜像: /源码镜像/,
        结果回读通道: /回读通道/,
        ['连不上的设备 ' + DUT1]: new RegExp(escaped(DUT1)),
        ['设备 ' + DUT0 + ' 上留下的 acl temp_11']: new RegExp(escaped(DUT0) + '[^\\n]*acl temp_11'),
        ['设备 ' + CLIENT0 + ' 上留下的 alias story_demo']: new RegExp(escaped(CLIENT0) + '[^\\n]*alias story_demo'),
      }),
      [],
      '同时缺的东西没有一次点完。成员看到的回答：\n' + checked.text,
    );
  });
});

// "3. Each item has a stable key, a Chinese name, a level, evidence and advice. There are four levels: 严重问题, 警告, 提示, 正常."
const HAS_CHINESE = /[\u4e00-\u9fff]/;

test('S11-1 规矩 3，每一项有稳定的 key、中文名、级别、证据和建议：回答里的每一项这五样都有', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'item-facts', { unreachable: [DUT1] });
    breakDevices(platform.devices);
    const checked = await precheckBed(door, bed, { jumpHost: JUMP_BARE, serialResetConfigured: false });
    const items = itemsOf(checked);
    assert.ok(items.length >= 8, 'setup: the answer carries the items of the scene:\n' + checked.said);
    const missing = items.flatMap((item) =>
      lacking({
        key: item.key.trim() !== '',
        中文名: HAS_CHINESE.test(item.name) && item.name !== item.key,
        级别是四种之一: (LEVELS as readonly string[]).includes(item.level),
        证据: item.evidence.trim() !== '',
        建议: item.suggestion.trim() !== '',
      }).map((fact) => (item.name || item.key || '（一项没有名字）') + ' 缺：' + fact),
    );
    assert.deepEqual(missing, [], '这些项缺东西。成员看到的回答：\n' + checked.said);
  });
});

test('S11-1 规矩 3，key 是稳定的：同一项在不同的环境、不同的几次检查里，key 不变', QUICK, async () => {
  await withPlatform(async (platform) => {
    const alt = [
      { name: 'story-alt-dut', type: 'load-balancer', address: '192.0.2.20/26' },
      { name: 'story-alt-client', type: 'client', address: '192.0.2.140/26' },
    ] as const;
    const one = await ownerWithBed(platform, 'stable-one', { unreachable: [DUT1] });
    const two = await ownerWithBed(platform, 'stable-two', { devices: alt, unreachable: ['story-alt-dut'] });
    breakDevices(platform.devices);
    const runs = [
      await precheckBed(one.door, one.bed, { jumpHost: JUMP_BARE }),
      await precheckBed(two.door, two.bed, { jumpHost: JUMP_BARE }),
      await precheckBed(one.door, one.bed, { jumpHost: JUMP_BARE }),
    ];
    const keysOf = new Map<string, Set<string>>();
    for (const item of runs.flatMap(itemsOf)) keysOf.set(item.name, (keysOf.get(item.name) ?? new Set<string>()).add(item.key));
    const changing = [...keysOf].filter(([, keys]) => keys.size > 1).map(([name, keys]) => name + ' 的 key：' + [...keys].join('、'));
    assert.deepEqual(changing, [], '同一项（同一个中文名）在这几次检查里的 key 不一样');
  });
});

test('S11-1 规矩 3，级别只有四种：严重问题、警告、提示、正常，别的级别一个也没有，屏幕上显示的也一样', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'levels', { unreachable: [DUT1] });
    breakDevices(platform.devices);
    const answers = [
      await precheckBed(door, bed, { jumpHost: JUMP_BARE, serialResetConfigured: false }),
      await precheckBed(door, bed, { layer: LAYER.beforeDispatch, targetBuild: 'Rel_STORY_9_9', neededIdentity: NEEDED, shownIdentity: OTHER }),
      await precheckBed(door, bed, { layer: LAYER.workbook, probe: { workbook_probe: { test_commands_non_empty: false, missing_command_cases: ['TC-01'] } } }),
    ];
    const seen = new Set([...answers.flatMap(itemsOf).map((item) => item.level), ...answers.flatMap(screenLevels)]);
    assert.deepEqual([...seen].filter((level) => !(LEVELS as readonly string[]).includes(level)), [], '出现了四种以外的级别');
    assert.deepEqual(LEVELS.filter((level) => !seen.has(level)), [], 'setup: the scenes show every one of the four levels');
  });
});

// "4. Three kinds: what can be repaired is repaired, and a start is refused only when that repair fails. Only an external connection cannot be filled in, and a person has to do it. The rest is a notice and does not block."
test('S11-1 规矩 4，能自动修的自己修：修复这一步把它们修好以后，开始不再被拒绝', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'fixes-itself');
    platform.devices.inOrder.framework_mirror = false;
    platform.devices.inOrder.excel_contract = false;
    // Every other item of the list was read and is in order (the serial channel, and the ten items the knowledge side checks), so the two
    // that fix themselves are all that stands between him and the start.
    const asked = await precheckBed(door, bed, { jumpHost: JUMP_OK, serialResetConfigured: true, probe: { extra_findings: knowledgeChecked } });
    assert.equal(readyOf(asked), false, 'setup: two items that fix themselves are not in order, so the start is refused:\n' + asked.said);
    const repaired = await precheckBed(door, bed, { jumpHost: JUMP_OK, serialResetConfigured: true, repair: true, probe: { extra_findings: knowledgeChecked } });
    assert.equal(readyOf(repaired), true, '能自动修的修好了，开始不该再被拒绝：\n' + repaired.said);
  });
});

test('S11-1 规矩 4，修不好才拒绝开始：修复这一步没有修好的那一项，回答写明它还没好，开始被拒绝', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'cannot-fix');
    platform.devices.inOrder.framework_mirror = false;
    platform.devices.inOrder.excel_contract = false;
    platform.devices.repairWorks.framework_mirror = false;
    const repaired = await precheckBed(door, bed, { jumpHost: JUMP_OK, repair: true });
    assert.deepEqual([...platform.devices.changes()].sort(), ['repair ' + ITEM.contract, 'repair ' + ITEM.mirror].sort(), 'setup: the repair step tried both items');
    assert.equal(readyOf(repaired), false, '有一项没修好，开始该被拒绝：\n' + repaired.said);
    assert.notEqual(itemOf(repaired, ITEM.mirror)?.level ?? '正常', '正常', '没修好的那一项不能写成正常：\n' + repaired.said);
    assert.equal(itemOf(repaired, ITEM.contract)?.level, '正常', '修好的那一项写成正常：\n' + repaired.said);
  });
});

test('S11-1 规矩 4，自动补不了的只有对外连接这一类，要人处理：跳板机和结果回读通道有问题，回答转给人去办，修复这一步不碰它们', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'outside');
    platform.devices.channel = 'none';
    platform.devices.inOrder.framework_mirror = false;
    const repaired = await precheckBed(door, bed, { jumpHost: JUMP_BARE, repair: true });
    const outside: string[] = [ITEM.jumpHost, ITEM.resultChannel];
    assert.deepEqual(
      outside.map((key) => [key, itemOf(repaired, key)?.level, itemOf(repaired, key)?.kind]),
      outside.map((key) => [key, '严重问题', KIND.person]),
      '对外连接的问题没有转给人去办。成员看到的回答：\n' + repaired.said,
    );
    assert.deepEqual(platform.devices.changes(), ['repair ' + ITEM.mirror], '修复这一步只该动能自动修的那一项');
    assert.equal(readyOf(repaired), false, '对外连接有问题，开始被拒绝：\n' + repaired.said);
  });
});

test('S11-1 规矩 4，其余的只提醒，不拦：只剩提醒的项时开始不被拒绝，提醒仍然列在回答里', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'warns-only');
    const checked = await precheckBed(door, bed, { jumpHost: JUMP_OK, serialResetConfigured: false, probe: { extra_findings: knowledgeChecked } });
    const warned = notInOrder(checked);
    assert.ok(warned.length > 0 && warned.every((item) => item.kind === KIND.warnsOnly), 'setup: only items that warn are not in order:\n' + checked.said);
    assert.equal(readyOf(checked), true, '只有提醒的项，不该拦开始：\n' + checked.said);
    assert.deepEqual(lacks(checked.text, { 串口复位通道: /串口复位通道/ }), [], '提醒要列在回答里：\n' + checked.text);
  });
});

// "5. Anything said to repair itself must have that repair. (reference system) A register pairs each item that can be repaired with where it is repaired, and a test holds the pair."
// (The list names the reference system here.) An item that says it fixes itself has an action that fixes it; one that says so
// without an action is refused.
test('S11-1 规矩 5，说了「会自动修」的，就必须真有那个修复动作：回答里每一项说会自动修的，修复这一步都真的修好它', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'real-repairs');
    for (const key of REPAIRABLE) platform.devices.inOrder[key] = false;
    const asked = await precheckBed(door, bed, { jumpHost: JUMP_OK });
    const promised = notInOrder(asked).filter((item) => item.kind === KIND.fixesItself).map((item) => item.key);
    assert.ok(promised.length > 0, 'setup: the answer says some items fix themselves:\n' + asked.said);
    const repaired = await precheckBed(door, bed, { jumpHost: JUMP_OK, repair: true });
    assert.deepEqual(
      promised.filter((key) => !platform.devices.changes().includes('repair ' + key)),
      [],
      '这些项说会自动修，修复这一步却没有对应的修复动作',
    );
    assert.deepEqual(
      promised.filter((key) => itemOf(repaired, key)?.level !== '正常'),
      [],
      '这些项说会自动修，修复以后还是没好。成员看到的回答：\n' + repaired.said,
    );
  });
});

test('S11-1 规矩 5，没有修复动作的项不许说自己会修：别的组件送来一项说会自动修、却没有人写过那个修复动作，回答不把它当作会自动修的项给出', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'made-up-repair');
    const checked = await precheckBed(door, bed, { jumpHost: JUMP_OK, claimsToFixItself: { key: 'story_made_up_item', name: '合成的一项' } });
    const claimed = itemsOf(checked).filter((item) => item.key === 'story_made_up_item' && item.kind === KIND.fixesItself);
    assert.deepEqual(claimed, [], '回答把一项没有修复动作的东西当作会自动修的项给出：\n' + checked.said);
  });
});

// "6. Advice after a failure must be an action that can be carried out, not only a direction."
// Read as: the suggestion of an item that failed does not stop at telling him to look (核对, 检查, 排查, 查看, 确认): it says what to
// do, and to what. A suggestion that opens with such a verb and goes on to nothing else is a direction.
const LOOKING = /^(?:先|请|须|需要|应当)?(?:在[^，、；。]{0,16}?)?(?:核对|检查|排查|查看|核查|核实|确认)/;

test('S11-1 规矩 6，失败时的建议必须是能直接执行的动作，不能只说方向：出了问题的项，建议都不是只叫他去看一看', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'suggestions', { unreachable: [DUT1] });
    breakDevices(platform.devices);
    const checked = await precheckBed(door, bed, { jumpHost: JUMP_BARE, serialResetConfigured: false });
    const failed = notInOrder(checked).filter((item) => item.level === '严重问题' || item.level === '警告');
    assert.ok(failed.length >= 5, 'setup: several items fail:\n' + checked.said);
    const directions = failed.filter((item) => item.suggestion.trim() === '' || LOOKING.test(item.suggestion.trim()));
    assert.deepEqual(
      directions.map((item) => item.name + '：' + item.suggestion),
      [],
      '这些项的建议只说了方向，没有说要做什么',
    );
  });
});

// "7. Do not echo the free text of an exception. It may hold a path or a credential. Give only a structured type and identity."
// An exception's own text never reaches the member; the answer says what failed (the item) in fixed words.
test('S11-1 规矩 7，不回显异常的自由文字：检查某一项时出错，出错的话里的路径和凭据一个字也不出现在回答里，回答只说是哪一项出了错', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'no-echo');
    platform.devices.fail('check ' + ITEM.mirror, leakyError());
    platform.devices.fail('check ' + ITEM.resultChannel, leakyError());
    platform.devices.fail('read residuals', leakyError());
    const checked = await precheckBed(door, bed, { jumpHost: JUMP_OK });
    assert.deepEqual(leaked(checked.said), [], '异常的话出现在回答里了：\n' + checked.said);
    assert.deepEqual(
      lacks(checked.text, { 出错的是自动化框架源码镜像这一项: /源码镜像/, 出错的是结果回读通道这一项: /回读通道/ }),
      [],
      '回答没有说是哪一项出了错：\n' + checked.text,
    );
  });
});

test('S11-1 规矩 7，预检自己报告的出错文字也不回显：成员看到的回答里没有它的路径和凭据', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'no-echo-runner');
    const checked = await precheckBed(door, bed, { jumpHost: JUMP_OK, runnerError: leakyError().message });
    assert.deepEqual(leaked(checked.said), [], '预检报告的出错文字出现在回答里了：\n' + checked.said);
  });
});

test('S11-1 规矩 7，修复这一步出错时，出错的话里的路径和凭据也不出现在回答里', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'no-echo-repair');
    platform.devices.inOrder.framework_mirror = false;
    platform.devices.fail('repair ' + ITEM.mirror, leakyError());
    const repaired = await precheckBed(door, bed, { jumpHost: JUMP_OK, repair: true });
    assert.deepEqual(leaked(repaired.said), [], '修复出错的话出现在回答里了：\n' + repaired.said);
  });
});

test('S11-1 规矩 7，清理这一步出错时，出错的话里的路径和凭据也不出现在回答里', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'no-echo-clear');
    platform.devices.leftOver = { [DUT0]: ['acl temp_11'] };
    platform.devices.fail('clear', leakyError());
    // He is shown what the devices hold first; he agrees to that list, and the clearing then fails with an error that carries a path and a credential.
    const told = await precheckBed(door, bed, { layer: LAYER.beforeDispatch });
    const cleared = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, clearing: 'agreed', agreedTo: toBeCleared(told) });
    assert.ok(platform.devices.log.some((entry) => entry.kind === 'change'), 'setup: 清理这一步要真的做到设备上，出错的是它。回答：\n' + cleared.said);
    assert.deepEqual(leaked(cleared.said), [], '清理出错的话出现在回答里了：\n' + cleared.said);
  });
});

// "8. Each word on the screen is defined in one place. An internal name is not shown."
test('S11-1 规矩 8，内部的叫法不上屏：屏幕上看不到项的 key、修复动作的名字和处理方式的内部名字', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'screen-words', { unreachable: [DUT1] });
    breakDevices(platform.devices);
    const answers = [
      await precheckBed(door, bed, { jumpHost: JUMP_BARE, serialResetConfigured: false }),
      await precheckBed(door, bed, { jumpHost: JUMP_BARE, repair: true }),
      await precheckBed(door, bed, { layer: LAYER.beforeDispatch, targetBuild: 'Rel_STORY_9_9', neededIdentity: NEEDED, shownIdentity: OTHER }),
    ];
    const internal = [...new Set([...answers.flatMap(itemsOf).flatMap((item) => [item.key, item.repair ?? '']), ...Object.values(KIND)])].filter((word) => word !== '');
    assert.ok(internal.length >= 8, 'setup: the answers carry internal names to look for');
    const onScreen = answers.flatMap((heard) => internal.filter((word) => heard.text.includes(word)).map((word) => word + '：' + heard.text.split('\n').find((line) => line.includes(word))));
    assert.deepEqual(onScreen, [], '内部的叫法出现在屏幕上了');
  });
});

test('S11-1 规矩 8，内部的叫法不上屏：重新核对网关和设备以后，屏幕上看不到被比较的字段名', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'screen-words-reread');
    const reread = await recheckBed(door, bed, { identity: OTHER, devices: [{ name: DUT0, address: '192.0.2.99', build: 'Rel_STORY_2_0_0' }] });
    const fields = differenceFields(reread);
    assert.ok(fields.length >= 3, 'setup: the re-read finds the changes of the scene:\n' + reread.said);
    assert.deepEqual(fields.filter((field) => reread.text.includes(field)), [], '被比较的字段名出现在屏幕上了。成员看到的回答：\n' + reread.text);
  });
});

test('S11-1 规矩 8，屏幕上的每个词只有一处定义：同一项在屏幕上、在回答的结构里、在不同的检查里，叫的是同一个名字', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'one-name', { unreachable: [DUT1] });
    breakDevices(platform.devices);
    const answers = [
      await precheckBed(door, bed, { jumpHost: JUMP_BARE, serialResetConfigured: false }),
      await precheckBed(door, bed, { layer: LAYER.beforeCompile, jumpHost: JUMP_OK }),
      await precheckBed(door, bed, { layer: LAYER.beforeDispatch }),
    ];
    const namesOf = new Map<string, Set<string>>();
    for (const item of answers.flatMap(itemsOf)) namesOf.set(item.key, (namesOf.get(item.key) ?? new Set<string>()).add(item.name));
    assert.deepEqual([...namesOf].filter(([, names]) => names.size > 1).map(([key, names]) => key + ' 的名字：' + [...names].join('、')), [], '同一项在不同的检查里叫法不一样');
    const unsaid = answers.flatMap((heard) => notInOrder(heard).filter((item) => !heard.text.includes(item.name)).map((item) => item.name));
    assert.deepEqual(unsaid, [], '这些项在屏幕上不是用回答结构里的名字写的');
  });
});

// "9. When the precheck itself fails, treat the environment as unknown. Do not treat it as a pass."
// When the check itself fails (not the environment), the answer says the environment is unknown and the start is not allowed on the
// strength of it.
const CHECKER_FAILS = [
  { what: 'check ' + ITEM.mirror, item: ITEM.mirror, name: '自动化框架源码镜像的检查出错' },
  { what: 'check ' + ITEM.resultChannel, item: ITEM.resultChannel, name: '结果回读通道的检查出错' },
  { what: 'read residuals', item: undefined, name: '读设备上留下的配置时出错' },
] as const;

for (const failing of CHECKER_FAILS) {
  test('S11-1 规矩 9，预检器自己出错，按「环境未知」处理，不当成通过：' + failing.name + '，回答说环境未知，开始被拒绝，出错的那一项不写成正常', QUICK, async () => {
    await withPlatform(async (platform) => {
      const { door, bed } = await ownerWithBed(platform, 'unknown-' + failing.what.replace(/\W+/g, '-'));
      const clean = await precheckBed(door, bed, { jumpHost: JUMP_OK, serialResetConfigured: true, probe: { extra_findings: knowledgeChecked } });
      assert.equal(readyOf(clean), true, 'setup: with nothing failing, the check lets the start go on:\n' + clean.said);
      platform.devices.fail(failing.what, leakyError());
      const checked = await precheckBed(door, bed, { jumpHost: JUMP_OK, serialResetConfigured: true, probe: { extra_findings: knowledgeChecked } });
      assert.equal(readyOf(checked), false, '检查自己出错，不能当成通过：\n' + checked.said);
      assert.deepEqual(lacks(checked.text, { 环境未知: /环境未知/ }), [], '回答要说环境未知：\n' + checked.text);
      if (failing.item !== undefined) assert.notEqual(itemOf(checked, failing.item)?.level ?? '正常', '正常', '出错的那一项不能写成正常：\n' + checked.said);
    });
  });
}

test('S11-1 规矩 9，预检自己报告出错，也按「环境未知」处理：回答说环境未知，开始被拒绝', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'unknown-runner');
    const checked = await precheckBed(door, bed, { jumpHost: JUMP_OK, runnerError: '预检没有返回结果' });
    assert.equal(readyOf(checked), false, '检查自己出错，不能当成通过：\n' + checked.said);
    assert.deepEqual(lacks(checked.text, { 环境未知: /环境未知/ }), [], '回答要说环境未知：\n' + checked.text);
  });
});

// ---------------------------------------------------------------------------------------------------------------- S11-2 to S11-3

// S11-2  A ready-made environment, with the device verification program already installed on it.
// Target: Circle first looks at whether that program's version suits. If it does, Circle uses it as it is. If it does not, Circle
// says so first, then upgrades it.
// The Hub's part: what the gateway of the environment shows of its rules (the identity T13 makes it report) is read again and set
// against the identity the Hub's workflows need (the one the registration keeps); the component says which is there and which is
// needed, before anything is changed. Installing and upgrading the program is Circle's own work on the jump host (case 11).
// Read as: "which version is there and which is needed" means the answer says of each of the two values which one it is.
/** What the pieces of an answer fail to say of the two identities: which one is on the gateway, and which one the Hub's workflows need. */
const lackingVersionRoles = (pieces: string[]): string[] =>
  lacking({
    现有的版本是哪个: pieces.some((piece) => piece.includes(OTHER) && /现有|网关上|读到|装着|当前|现在|报出|显示|实际|发现/.test(piece)),
    需要的版本是哪个: pieces.some((piece) => piece.includes(NEEDED) && /需要|要求|登记|应当|所需|期望|应为|预期/.test(piece)),
  });

test('S11-2 接入的现成环境上已经装着上机验证用的程序，版本合适就直接用，不装也不改任何东西：重新核对和预检查都说一致，登记和设备上的东西都原样不动', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'program-suits');
    const before = { registered: await platform.route(bed), listed: (await listBeds(door)).data };
    const reread = await recheckBed(door, bed, { identity: NEEDED });
    assert.equal(reread.isError, false, '版本合适，重新核对不该出错：\n' + reread.said);
    assert.deepEqual(differencesOf(reread), [], '版本合适，不该列出差别：\n' + reread.said);
    // What Circle read goes with the call: the build, the free addresses, the match of the executor's rules, and both identities (equal).
    const checked = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, probe: { bed_probe: ALL_READINGS } });
    assert.deepEqual(notInOrder(checked).map((item) => item.name), [], '版本合适，预检查不该有问题：\n' + checked.said);
    assert.equal(readyOf(checked), true, '版本合适，开始不该被拒绝：\n' + checked.said);
    assert.deepEqual(platform.devices.changes(), [], '版本合适，设备上什么也不该动');
    assert.deepEqual({ registered: await platform.route(bed), listed: (await listBeds(door)).data }, before, '版本合适，环境的登记什么也不该变');
  });
});

test('S11-2 接入的现成环境上的程序版本不合适，先说明现有的版本和需要的版本，再升级：重新核对写明读到的是哪一个、需要的是哪一个，说明的时候什么也没改', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'program-differs');
    const before = { registered: await platform.route(bed), listed: (await listBeds(door)).data };
    const reread = await recheckBed(door, bed, { identity: OTHER });
    assert.deepEqual(
      lackingVersionRoles([...segments(reread.text), ...differencesOf(reread)]),
      [],
      '重新核对没有说明哪个是现有的版本、哪个是需要的版本。成员看到的回答：\n' + reread.said,
    );
    assert.deepEqual({ registered: await platform.route(bed), listed: (await listBeds(door)).data }, before, '说明的时候环境的登记就变了');
    assert.deepEqual(differencesOf(await recheckBed(door, bed, { identity: NEEDED })), [], '说明以后，登记里需要的版本还是原来那个');
  });
});

test('S11-2 接入的现成环境上的程序版本不合适，先说明现有的版本和需要的版本，再升级：预检查写明读到的是哪一个、需要的是哪一个，开始被拒绝', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'program-differs-precheck');
    const checked = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, neededIdentity: NEEDED, shownIdentity: OTHER });
    assert.equal(readyOf(checked), false, '版本不合适，开始该被拒绝：\n' + checked.said);
    assert.deepEqual(
      lackingVersionRoles([...segments(checked.text), ...notInOrder(checked).flatMap((item) => [item.evidence, item.suggestion])]),
      [],
      '预检查没有把现有的版本和需要的版本写出来。成员看到的回答：\n' + checked.text,
    );
    assert.deepEqual(platform.devices.changes(), [], '说明的时候设备上什么也不该动');
  });
});

// S11-3  Another system also runs on that ready-made environment.
// Target: Circle first says what it sees running there and touches nothing of the other people's. He decides whether the
// onboarding goes on.
// The Hub's part: what Circle saw is handed to the registration; the component stops, lists it, registers nothing and touches
// nothing until he has decided, and registers only when he says to go on.
const SEEN = ['另一支团队的运行器占着跳板机的 8443 端口', '设备 ' + DUT0 + ' 上有别人开着的会话'];

test('S11-3 现成环境还有别的系统在用，先说明看到什么在运行，不动别人的东西：看到的逐条说给他，环境没有登记，设备上什么也没动', QUICK, async () => {
  await withPlatform(async (platform) => {
    const door = platform.door(person('synthetic-owner'));
    const bed = 'story-bed-others-run';
    const told = await registerBed(door, inventoryOf(bed), { foreign: SEEN });
    assert.deepEqual(
      lacks(told.said, Object.fromEntries(SEEN.map((seen) => [seen, new RegExp(escaped(seen))]))),
      [],
      '没有把看到的在运行的东西逐条说出来。成员看到的回答：\n' + told.said,
    );
    assert.deepEqual((await listBeds(door)).beds, [], '他还没有决定，环境不能登记');
    assert.equal(await platform.route(bed), null, '他还没有决定，环境不能登记');
    assert.deepEqual(platform.devices.log, [], '设备上什么也不该动');
  });
});

test('S11-3 现成环境还有别的系统在用，不动别人的东西：别的成员已经登记了这套环境，他再去登记就被拒绝，别人的登记原样不动，回答写明是谁的', QUICK, async () => {
  await withPlatform(async (platform) => {
    const first = person('synthetic-first');
    const second = person('synthetic-second');
    const bed = 'story-bed-someone-elses';
    const mine = platform.door(first);
    assert.equal((await registerBed(mine, inventoryOf(bed), { identity: NEEDED })).isError, false, 'setup: the first member registers the environment');
    assert.equal((await acquireBed(mine, bed)).isError, false, 'setup: he books it');
    const before = { registered: await platform.route(bed), listed: (await listBeds(mine)).data };
    const tried = await registerBed(platform.door(second), inventoryOf(bed, { devices: [DEVICES[0]!] }), { identity: OTHER });
    assert.equal(tried.isError, true, '别人已经登记的环境，另一个人登记不了：\n' + tried.said);
    assert.deepEqual(lacks(tried.said, { ['这套环境是谁的（' + first.name + '）']: new RegExp(escaped(first.name)) }), [], '成员看到的回答：\n' + tried.said);
    assert.deepEqual({ registered: await platform.route(bed), listed: (await listBeds(mine)).data }, before, '别人的登记和占用被动了');
  });
});

test('S11-3 看到别人的系统在运行时，要不要继续接入由他决定，他没有决定之前不继续：没有他的话，再提交几次也不登记；他说继续，才登记到他名下', QUICK, async () => {
  await withPlatform(async (platform) => {
    const owner = person('synthetic-owner');
    const door = platform.door(owner);
    const bed = 'story-bed-he-decides';
    for (const attempt of [1, 2]) {
      await registerBed(door, inventoryOf(bed), { foreign: SEEN });
      assert.deepEqual((await listBeds(door)).beds, [], '他没有决定之前不继续：第 ' + attempt + ' 次交过以后环境就登记了');
    }
    const decided = await registerBed(door, inventoryOf(bed), { foreign: SEEN, foreignDecided: true });
    assert.equal(decided.isError, false, '他说继续以后，登记该成功：\n' + decided.said);
    assert.deepEqual((await listBeds(door)).beds.map((listed) => [listed.bed, listed.owner]), [[bed, owner.name]], '他说继续以后，环境登记在他名下');
  });
});

// ---------------------------------------------------------------------------------------------------------------- S11-6, S11-7

// S11-6  What is read from the devices differs from what is asked (a device missing, a wrong version, an address clash).
// Target: the differences are listed. He decides: change the environment, or go on with what is registered, and then fewer of
// the original cases can be compiled.
// The Hub's part: a missing device is listed by the registration (what Circle read against how many devices the compile asks
// for); a wrong version and a clash of addresses are listed by the check of the environment before the devices are used. Each
// difference names the device and the item. Nothing is registered until he decides; when he goes on with what was read, the
// component says which original cases can no longer be compiled.
const ASKED_DEVICES = { 'load-balancer': 2, client: 1 };
/** An environment with one load balancer short of what the compile asks for. */
const ONE_SHORT = [DEVICES[0]!, DEVICES[2]!];
/** The original cases of such a compile: one needs one load balancer, two need two. */
const CASES: CaseNeed[] = [
  { autoid: 'story-case-1', devices: { 'load-balancer': 1 } },
  { autoid: 'story-case-2', devices: { 'load-balancer': 2 } },
  { autoid: 'story-case-3', devices: { 'load-balancer': 2, client: 1 } },
];

test('S11-6 读到的设备和要求不一致，逐条列出差别，写明是哪台设备、哪一项：少一台，写明是哪一种设备、要几台、读到几台', QUICK, async () => {
  await withPlatform(async (platform) => {
    const door = platform.door(person('synthetic-owner'));
    const told = await registerBed(door, inventoryOf('story-bed-one-short', { devices: ONE_SHORT }), { asked: ASKED_DEVICES });
    assert.ok(
      [...segments(told.text), ...differencesOf(told)].some((piece) => piece.includes('load-balancer') && /(^|\D)2(\D|$)/.test(piece) && /(^|\D)1(\D|$)/.test(piece)),
      '没有写明少的是哪一种设备、要几台、读到几台。成员看到的回答：\n' + told.said,
    );
  });
});

test('S11-6 读到的设备和要求不一致，逐条列出差别，写明是哪台设备、哪一项：版本不对，写明是哪台设备、读到的版本和要求的版本', QUICK, async () => {
  await withPlatform(async (platform) => {
    const OLD = 'Rel_STORY_OLD_1';
    const NEW = 'Rel_STORY_NEW_2';
    const { door, bed } = await ownerWithBed(platform, 'wrong-version', { builds: { [DUT0]: OLD } });
    const checked = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, targetBuild: NEW });
    const wrong = itemsOf(checked).find((item) => item.device === DUT0 && item.level !== '正常');
    assert.ok(wrong, '没有一项指出 ' + DUT0 + ' 的版本不对。成员看到的回答：\n' + checked.text);
    assert.deepEqual(
      lacks([wrong.name, wrong.evidence, wrong.suggestion].join('；'), { 读到的版本: new RegExp(OLD), 要求的版本: new RegExp(NEW) }),
      [],
      '没有写明读到的版本和要求的版本。成员看到的回答：\n' + checked.text,
    );
  });
});

test('S11-6 读到的设备和要求不一致，逐条列出差别，写明是哪台设备、哪一项：地址冲突，写明是哪个地址、哪几台设备有它', QUICK, async () => {
  await withPlatform(async (platform) => {
    const clash = '192.0.2.10/26';
    const devices = [
      { name: DEVICES[0]!.name, type: DEVICES[0]!.type, address: clash },
      { name: DEVICES[1]!.name, type: DEVICES[1]!.type, address: clash },
      DEVICES[2]!,
    ];
    const { door, bed } = await ownerWithBed(platform, 'address-clash', { devices });
    const checked = await precheckBed(door, bed, { layer: LAYER.beforeDispatch });
    const reported = itemsOf(checked).filter((item) => item.level !== '正常' && item.evidence.includes(clash));
    assert.ok(reported.length > 0, '没有一项指出地址冲突。成员看到的回答：\n' + checked.text);
    assert.deepEqual(
      lacks(reported.map((item) => [item.name, item.device ?? '', item.evidence, item.suggestion].join('；')).join('\n'), {
        冲突的地址: new RegExp(escaped(clash)),
        ['有这个地址的设备 ' + DEVICES[0]!.name]: new RegExp(escaped(DEVICES[0]!.name)),
        ['有这个地址的设备 ' + DEVICES[1]!.name]: new RegExp(escaped(DEVICES[1]!.name)),
      }),
      [],
      '没有写明冲突的地址和有这个地址的设备。成员看到的回答：\n' + checked.text,
    );
  });
});

test('S11-6 差别列出以后由他决定：他没有决定之前什么也没登记', QUICK, async () => {
  await withPlatform(async (platform) => {
    const door = platform.door(person('synthetic-owner'));
    const bed = 'story-bed-undecided';
    const told = await registerBed(door, inventoryOf(bed, { devices: ONE_SHORT }), { asked: ASKED_DEVICES });
    assert.equal(told.isError, true, 'setup: the registration stops at the difference:\n' + told.said);
    assert.deepEqual((await listBeds(door)).beds, [], '他没有决定，环境就登记了');
    assert.equal(await platform.route(bed), null, '他没有决定，环境就登记了');
  });
});

test('S11-6 差别列出以后由他决定：他决定改环境，补上那台设备以后再提交，登记成功，不再有差别要他决定', QUICK, async () => {
  await withPlatform(async (platform) => {
    const door = platform.door(person('synthetic-owner'));
    const bed = 'story-bed-changed';
    await registerBed(door, inventoryOf(bed, { devices: ONE_SHORT }), { asked: ASKED_DEVICES });
    const again = await registerBed(door, inventoryOf(bed), { asked: ASKED_DEVICES });
    assert.equal(again.isError, false, '环境改好了，登记该成功：\n' + again.said);
    assert.deepEqual(differencesOf(again), [], '环境改好了，不该再有差别');
    assert.deepEqual((await listBeds(door)).beds.map((listed) => listed.bed), [bed]);
  });
});

test('S11-6 差别列出以后由他决定：他决定按现有的登记继续，登记的就是读到的设备，能编的原始用例少了哪些，回答说明白', QUICK, async () => {
  await withPlatform(async (platform) => {
    const door = platform.door(person('synthetic-owner'));
    const bed = 'story-bed-goes-on';
    const registered = await registerBed(door, inventoryOf(bed, { devices: ONE_SHORT }), { asked: ASKED_DEVICES, differenceDecided: true });
    assert.equal(registered.isError, false, '他决定继续，登记该成功：\n' + registered.said);
    const route = (await platform.route(bed)) as { data?: { devices?: Array<{ name?: string }> } } | null;
    assert.deepEqual(route?.data?.devices?.map((device) => device.name), ONE_SHORT.map((device) => device.name), '登记的就是读到的设备');
    const matched = await matchBeds(door, CASES);
    const cases = casesOf(matched, bed);
    assert.deepEqual(
      { 不能编了: [...cases.blocked].sort(), 还能编: [...cases.compilable].sort() },
      { 不能编了: ['story-case-2', 'story-case-3'], 还能编: ['story-case-1'] },
      '没有说明白能编的原始用例少了哪些。成员看到的回答：\n' + matched.said,
    );
  });
});

// S11-7  Configuration left on the devices from before.
// Target: Circle first says what is to be cleared. After he agrees, it clears the devices to a clean state.
// The Hub's part: the check names, per device, what it found; nothing is cleared before he agrees; after he agrees exactly what was
// named is cleared and the devices are read again to see that they are clean. A risky command (clearing configuration) follows
// Circle's approval setting (case 8, Circle's side): the tool through which it is done must not announce itself as read only.
const LEFT_OVER = { [DUT0]: ['acl temp_11', 'route static 192.0.2.128/26'], [CLIENT0]: ['alias story_demo'] };
const leftOverLines = Object.entries(LEFT_OVER).flatMap(([device, items]) => items.map((item) => device + ': ' + item));

test('S11-7 设备上有以前留下的配置，先说明要清掉哪些，他同意之前什么也不清：逐台说出留下了什么，要求清也不清，设备上的东西原样', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'left-over-asked');
    platform.devices.leftOver = structuredClone(LEFT_OVER);
    const told = await precheckBed(door, bed, { layer: LAYER.beforeDispatch });
    assert.deepEqual(
      lacks(told.said, Object.fromEntries(Object.entries(LEFT_OVER).flatMap(([device, items]) => items.map((item) => [device + ' 上留下的 ' + item, new RegExp(escaped(device) + '[^\\n]*' + escaped(item))])))),
      [],
      '没有逐台说出要清掉哪些。成员看到的回答：\n' + told.said,
    );
    const pushed = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, clearing: 'asked' });
    assert.deepEqual(platform.devices.changes(), [], '他没有同意，设备上的东西就被动了：\n' + pushed.said);
    assert.deepEqual(platform.devices.leftOver, LEFT_OVER, '他没有同意，设备上留下的东西少了');
  });
});

test('S11-7 他同意以后，把说明过的配置清到干净的状态，再读一次确认干净：清的正是说明过的那些，清完又读了设备，回答说干净了', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'left-over-agreed');
    platform.devices.leftOver = structuredClone(LEFT_OVER);
    const told = await precheckBed(door, bed, { layer: LAYER.beforeDispatch });
    const named = toBeCleared(told);
    assert.deepEqual([...named].sort(), [...leftOverLines].sort(), 'setup: the first answer names what is to be cleared:\n' + told.said);
    const cleared = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, clearing: 'agreed', agreedTo: named });
    const clears = platform.devices.log.filter((entry) => entry.kind === 'change');
    assert.equal(clears.length, 1, '清理只该做一次：\n' + clears.map((entry) => entry.what).join('\n'));
    assert.deepEqual(clears[0]!.what.replace(/^clear /, '').split(' | ').sort(), [...named].sort(), '清的和说明过的不一样');
    const afterClear = platform.devices.log.slice(platform.devices.log.indexOf(clears[0]!) + 1);
    assert.ok(afterClear.some((entry) => entry.kind === 'read'), '清完以后没有再读一次设备确认');
    assert.deepEqual(platform.devices.leftOver, { [DUT0]: [], [CLIENT0]: [] }, '设备上还有东西没清掉');
    assert.equal(cleared.isError, false, '清完以后回答该说干净：\n' + cleared.said);
    assert.deepEqual(toBeCleared(cleared), [], '清完以后不该再列出要清的东西：\n' + cleared.said);
  });
});

test('S11-7 他同意以后清，再读一次发现没清干净：回答不说干净，把还剩的写出来', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'left-over-stuck');
    platform.devices.leftOver = structuredClone(LEFT_OVER);
    platform.devices.clearWorks = false;
    // He is shown what the devices hold first and agrees to that list; the clearing is done and does not take.
    const told = await precheckBed(door, bed, { layer: LAYER.beforeDispatch });
    const cleared = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, clearing: 'agreed', agreedTo: toBeCleared(told) });
    assert.ok(platform.devices.log.some((entry) => entry.kind === 'change'), 'setup: 清理这一步要真的做到设备上。回答：\n' + cleared.said);
    assert.equal(cleared.isError, true, '没清干净，回答不该说干净：\n' + cleared.said);
    assert.notEqual(readyOf(cleared), true, '没清干净，回答不该说开始可以继续：\n' + cleared.said);
    assert.deepEqual(lacks(cleared.said, { 还剩的东西: new RegExp(escaped(leftOverLines[0]!)) }), [], '没有把还剩的写出来：\n' + cleared.said);
  });
});

test('S11-7 他同意的是说明过的那些：说明以后、同意以前设备上新出现的配置，没有说明过，不跟着清', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'left-over-new');
    platform.devices.leftOver = structuredClone(LEFT_OVER);
    const told = await precheckBed(door, bed, { layer: LAYER.beforeDispatch });
    assert.deepEqual([...toBeCleared(told)].sort(), [...leftOverLines].sort(), 'setup: the first answer names what is to be cleared:\n' + told.said);
    const added = 'acl added_after_the_explanation';
    platform.devices.leftOver[DUT0] = [...(platform.devices.leftOver[DUT0] ?? []), added];
    const cleared = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, clearing: 'agreed', agreedTo: toBeCleared(told) });
    assert.deepEqual(platform.devices.leftOver[DUT0], [added], '他同意的只是说明过的那些，后来出现的 ' + added + ' 没有说明过，不该被清掉。回答：\n' + cleared.said);
  });
});

test('S11-7 他同意的是说明过的那些：调用里只写了他同意、没有写同意的是哪些时，说明以后才出现的配置也不跟着清', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'left-over-no-list');
    platform.devices.leftOver = structuredClone(LEFT_OVER);
    const told = await precheckBed(door, bed, { layer: LAYER.beforeDispatch });
    assert.deepEqual([...toBeCleared(told)].sort(), [...leftOverLines].sort(), 'setup: the first answer names what is to be cleared:\n' + told.said);
    const added = 'acl added_after_the_explanation';
    platform.devices.leftOver[DUT0] = [...(platform.devices.leftOver[DUT0] ?? []), added];
    const cleared = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, clearing: 'agreed' });
    assert.ok((platform.devices.leftOver[DUT0] ?? []).includes(added), '后来出现的 ' + added + ' 从没有向他说明过，却被清掉了。回答：\n' + cleared.said);
  });
});

test('S11-7 他同意之前什么也不清：标成只读的预检查工具，调用里写上「修复、清理、他已同意」也不动设备', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'left-over-read-only');
    platform.devices.leftOver = structuredClone(LEFT_OVER);
    const tool = (await platform.tools()).find((announced) => announced.name === CHECKS_THROUGH);
    assert.equal(tool?.readOnly, true, 'setup: ' + CHECKS_THROUGH + ' 把自己标成只读');
    const told = await checkToldToChange(door, bed);
    assert.deepEqual(platform.devices.changes(), [], CHECKS_THROUGH + ' 标成只读，却改了设备：\n' + told.said);
    assert.deepEqual(platform.devices.leftOver, LEFT_OVER, CHECKS_THROUGH + ' 标成只读，设备上留下的东西却少了');
  });
});

test('S11-7 清掉设备上的配置是有风险的命令，按 Circle 的审批设置：能做这件事的工具不把自己标成只读', QUICK, async () => {
  await withPlatform(async (platform) => {
    const tool = (await platform.tools()).find((announced) => announced.name === CLEARS_THROUGH);
    assert.ok(tool, '平台没有 ' + CLEARS_THROUGH + ' 这个工具');
    assert.notEqual(tool.readOnly, true, CLEARS_THROUGH + ' 能清设备上的配置，却把自己标成只读：Circle 的手动审批不会问他');
  });
});

test('S11-7 他同意的是说明过的那些：什么也没有向他说明过，调用里只写了他同意，设备上留下的配置也不清，回答把要清的东西说给他', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'left-over-never-told');
    platform.devices.leftOver = structuredClone(LEFT_OVER);
    const cleared = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, clearing: 'agreed' });
    assert.deepEqual(platform.devices.changes(), [], '没有向他说明过要清哪些，调用里写上「他已同意」，设备上的东西就被清了：\n' + cleared.said);
    assert.deepEqual(platform.devices.leftOver, LEFT_OVER, '设备上留下的东西少了');
    assert.deepEqual([...toBeCleared(cleared)].sort(), [...leftOverLines].sort(), '回答要把要清的东西说给他：\n' + cleared.said);
  });
});

// S11-1 and S11-7, an environment whose devices the component has no way to read. The component reads the devices through functions it
// owns (a check of an item, of the result channel and of what a device holds, a repair, a clearing); a member's Circle cannot hand a
// function over MCP, so a component that is only reached over MCP and was given none has nothing to read the devices with (the option
// withoutDeviceFunctions of support/platform-precheck.ts). Something that was not read is unknown (rule 9 of the owner's list: "预检器
// 自己出错，按「环境未知」处理，不当成通过"; and "没有对应的查看命令可核对，不当成干净"): the answer does not say the devices are in
// order or clean, does not say the start may go on, does not report a clearing as done, and says the environment is unknown. Each test
// first runs the same call on a component whose devices answer and are in order, so that an answer that is always "unknown" does not pass.

/** The items of the check that need a device to be read. */
const NEEDS_A_DEVICE: readonly string[] = [...REPAIRABLE, ITEM.resultChannel, 'residual_config', 'bed_residual_scan'];
const claimedInOrder = (heard: Heard): string[] => itemsOf(heard).filter((item) => NEEDS_A_DEVICE.includes(item.key) && item.level === '正常').map((item) => item.key + '：' + item.evidence);

test('S11-1 组件没有办法读设备：正式编译之前的预检查不说设备都没问题，不说开始可以继续，说环境未知', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'reads-control');
    const control = await precheckBed(door, bed, { jumpHost: JUMP_OK, serialResetConfigured: true, probe: { extra_findings: knowledgeChecked } });
    assert.equal(readyOf(control), true, '对照：设备读得到、都在位，预检查让开始继续：\n' + control.said);
  });
  await withPlatform(
    async (platform) => {
      const { door, bed } = await ownerWithBed(platform, 'reads-nothing');
      const checked = await precheckBed(door, bed, { jumpHost: JUMP_OK, serialResetConfigured: true, probe: { extra_findings: knowledgeChecked } });
      assert.notEqual(readyOf(checked), true, '组件一台设备也没有读过，回答却说开始可以继续：\n' + checked.said);
      assert.deepEqual(claimedInOrder(checked), [], '没有读过的东西被写成了正常：\n' + checked.said);
      assert.deepEqual(lacks(checked.text, { 环境未知: /环境未知/ }), [], '回答要说环境未知：\n' + checked.text);
    },
    { withoutDeviceFunctions: true },
  );
});

test('S11-1 组件没有办法读设备：上机之前的预检查也不说开始可以继续，不把没读过的设备上留下的配置说成没有，说环境未知', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'dispatch-control');
    const control = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, probe: { bed_probe: ALL_READINGS } });
    assert.equal(readyOf(control), true, '对照：设备读得到、什么也没留下，预检查让开始继续：\n' + control.said);
  });
  await withPlatform(
    async (platform) => {
      const { door, bed } = await ownerWithBed(platform, 'dispatch-reads-nothing');
      const checked = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, probe: { bed_probe: ALL_READINGS } });
      assert.notEqual(readyOf(checked), true, '组件一台设备也没有读过，回答却说开始可以继续：\n' + checked.said);
      assert.deepEqual(claimedInOrder(checked), [], '没有读过的设备上的残留被写成了没有：\n' + checked.said);
      assert.deepEqual(lacks(checked.text, { 环境未知: /环境未知/ }), [], '回答要说环境未知：\n' + checked.text);
    },
    { withoutDeviceFunctions: true },
  );
});

test('S11-7 组件没有办法读设备：他问设备上有没有以前留下的配置，回答不说设备是干净的，说环境未知', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'asks-control');
    const control = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, clearing: 'asked', probe: { bed_probe: ALL_READINGS } });
    assert.equal(control.isError, false, '对照：设备读得到、什么也没留下，回答说干净：\n' + control.said);
    assert.equal(readyOf(control), true, '对照：干净的环境，开始可以继续：\n' + control.said);
  });
  await withPlatform(
    async (platform) => {
      const { door, bed } = await ownerWithBed(platform, 'asks-reads-nothing');
      const told = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, clearing: 'asked', probe: { bed_probe: ALL_READINGS } });
      assert.notEqual(readyOf(told), true, '组件没有读过设备，回答却说设备是干净的、开始可以继续：\n' + told.said);
      assert.deepEqual(lacks(told.text, { 环境未知: /环境未知/ }), [], '回答要说环境未知：\n' + told.text);
    },
    { withoutDeviceFunctions: true },
  );
});

test('S11-7 他同意清理，组件没有办法读设备，也没有办法清：清理不算做完，回答不说设备干净，说环境未知', QUICK, async () => {
  // What he agreed to is what Circle read on the devices with its own terminal and showed him: the lines are in the call.
  const shown = [DUT0 + ': acl temp_11', CLIENT0 + ': alias story_demo'];
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'agrees-control');
    platform.devices.leftOver = { [DUT0]: ['acl temp_11'], [CLIENT0]: ['alias story_demo'] };
    const control = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, clearing: 'agreed', agreedTo: shown });
    assert.equal(control.isError, false, '对照：能清、清完又读了设备，回答说干净：\n' + control.said);
  });
  await withPlatform(
    async (platform) => {
      const { door, bed } = await ownerWithBed(platform, 'agrees-reads-nothing');
      const cleared = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, clearing: 'agreed', agreedTo: shown });
      assert.equal(cleared.isError, true, '组件没有办法清，也没有办法读回来确认，回答却说清理做完了、设备干净：\n' + cleared.said);
      assert.notEqual(readyOf(cleared), true, '清理没有做成，回答不该说开始可以继续：\n' + cleared.said);
      assert.deepEqual(lacks(cleared.text, { 环境未知: /环境未知/ }), [], '回答要说环境未知：\n' + cleared.text);
      assert.deepEqual(platform.devices.changes(), [], '组件没有动过任何设备');
    },
    { withoutDeviceFunctions: true },
  );
});

// ---------------------------------------------------------------------------------------------------------------- S11-10, S11-11

// S11-10  The onboarding broke off halfway (Circle was closed, or the network went).
// Target: after it is opened again the onboarding goes on from where it stopped, not from the start.
// The Hub's side of that sentence: the component keeps what the onboarding has done (which steps are finished, what was read) for the
// environment; the member's Circle, opened again on a new connection with his own credential, asks for the same environment and is
// told which steps are finished and where to go on, so it does not repeat a finished step. The progress is his: another member does
// not read or change it, and writing the owner's name into the call does not help. Circle itself decides after which step it tells the
// component; the tests stand in for it with the four steps of 11-1.

/** The steps of an onboarding as 11-1 lists them: log in to the jump host, install the program of the device verification, read the devices, put them in a list for him to confirm. */
const ONBOARDING = ['登录跳板机', '安装上机验证程序', '读出设备', '整理成清单'] as const;
/** What the first step read, told to the component with it: the address of the jump host. */
const READ_AT_THE_FIRST_STEP = '192.0.2.77';
/** The words that say a step is finished, and the words that say where the work goes on. */
const SAYS_FINISHED = /完成|做完|做好/;
const SAYS_GOES_ON = /接着|继续|下一步|从[^，；。\n]{0,20}开始/;
/** The pieces of a text, one after the other: lines, and what a comma, a semicolon or a full stop sets apart. */
const clauses = (said: string): string[] => said.split(/[\n；。，]/).map((piece) => piece.trim()).filter((piece) => piece !== '');

/** Which of the steps a text says are finished, and which it says the work goes on with. */
function standing(said: string): { finished: string[]; goesOn: string[] } {
  const pieces = clauses(said);
  const named = (says: (piece: string) => boolean): string[] => ONBOARDING.filter((step) => pieces.some((piece) => piece.includes(step) && says(piece)));
  return { finished: named((piece) => SAYS_FINISHED.test(piece) && !SAYS_GOES_ON.test(piece)), goesOn: named((piece) => SAYS_GOES_ON.test(piece)) };
}

/** Circle logs in to the jump host and installs the program, telling the component after each step. */
async function twoStepsDone(platform: Platform, who: ReturnType<typeof person>, bed: string): Promise<void> {
  const door = platform.door(who);
  const first = await noteOnboardingStep(door, bed, { done: ONBOARDING[0], next: ONBOARDING[1], left: ONBOARDING.slice(1), read: { jump_host: READ_AT_THE_FIRST_STEP } });
  assert.equal(first.isError, false, 'setup: Circle tells the component the first step is done:\n' + first.said);
  const second = await noteOnboardingStep(door, bed, { done: ONBOARDING[1], next: ONBOARDING[2], left: ONBOARDING.slice(2) });
  assert.equal(second.isError, false, 'setup: Circle tells the component the second step is done:\n' + second.said);
}

test('S11-10 初始化做到一半断了（Circle 关了，或者网络断了），重新打开以后接着做，不从头来：同一个成员重新连上，问同一套环境，说明哪些步骤已经做完，从哪一步接着做', QUICK, async () => {
  await withOnboarding(async (platform) => {
    const owner = person('synthetic-owner');
    await twoStepsDone(platform, owner, 'story-bed-resume');
    await platform.reconnect(owner);
    const told = await askOnboarding(platform.door(owner), 'story-bed-resume');
    assert.equal(told.isError, false, told.said);
    const now = standing(told.text);
    assert.deepEqual(
      lacking({
        ['说明第一步（' + ONBOARDING[0] + '）已经做完']: now.finished.includes(ONBOARDING[0]),
        ['说明第二步（' + ONBOARDING[1] + '）已经做完']: now.finished.includes(ONBOARDING[1]),
        ['没有把还没做的第三步（' + ONBOARDING[2] + '）说成做完了']: !now.finished.includes(ONBOARDING[2]),
        ['没有把还没做的第四步（' + ONBOARDING[3] + '）说成做完了']: !now.finished.includes(ONBOARDING[3]),
        ['说明从第三步（' + ONBOARDING[2] + '）接着做']: now.goesOn.includes(ONBOARDING[2]),
        '没有叫他从头做第一步或者第二步': !now.goesOn.includes(ONBOARDING[0]) && !now.goesOn.includes(ONBOARDING[1]),
      }),
      [],
      '重新连上以后，组件说的是：\n' + told.text,
    );
  });
});

test('S11-10 初始化做到一半断了，重新打开以后接着做，不从头来：断以前读到的东西还在，不用再读一遍', QUICK, async () => {
  await withOnboarding(async (platform) => {
    const owner = person('synthetic-owner');
    await twoStepsDone(platform, owner, 'story-bed-kept');
    await platform.reconnect(owner);
    const told = await askOnboarding(platform.door(owner), 'story-bed-kept');
    assert.equal(told.isError, false, told.said);
    assert.ok(told.said.includes(READ_AT_THE_FIRST_STEP), '第一步读到的跳板机地址 ' + READ_AT_THE_FIRST_STEP + ' 重新连上以后读不回来：\n' + told.said);
  });
});

test('S11-10 初始化做到一半断了，重新打开以后接着做，不从头来：进度是一套环境一份，他另一套环境的初始化没有因此被说成做过', QUICK, async () => {
  await withOnboarding(async (platform) => {
    const owner = person('synthetic-owner');
    await twoStepsDone(platform, owner, 'story-bed-first');
    await platform.reconnect(owner);
    const told = await askOnboarding(platform.door(owner), 'story-bed-second');
    assert.deepEqual(standing(told.text).finished, [], '另一套环境什么也没做过，不能说有步骤做完了：\n' + told.text);
    assert.ok(!told.said.includes(READ_AT_THE_FIRST_STEP), '另一套环境的回答里带着第一套环境读到的东西：\n' + told.said);
  });
});

test('S11-10 初始化的进度是他的：别的成员问这套环境初始化做到哪一步，读不到他的进度', QUICK, async () => {
  await withOnboarding(async (platform) => {
    const owner = person('synthetic-owner');
    const other = person('synthetic-colleague');
    await twoStepsDone(platform, owner, 'story-bed-his');
    const told = await askOnboarding(platform.door(other), 'story-bed-his');
    const leaked = [...ONBOARDING.slice(0, 2), READ_AT_THE_FIRST_STEP].filter((fact) => told.said.includes(fact));
    assert.deepEqual(leaked, [], '别的成员问，回答里不该有他做到哪一步、读到什么：\n' + told.said);
  });
});

test('S11-10 初始化的进度是他的：别的成员写上他的名字，也读不到、改不了他的进度，他的进度原样不动', QUICK, async () => {
  await withOnboarding(async (platform) => {
    const owner = person('synthetic-owner');
    const other = person('synthetic-colleague');
    await twoStepsDone(platform, owner, 'story-bed-guarded');
    const door = platform.door(other);
    const read = await askOnboarding(door, 'story-bed-guarded', owner);
    assert.equal(read.isError, true, '别的成员的 Circle 写上了他的名字来读他的进度，平台要拒绝：\n' + read.said);
    const leaked = [...ONBOARDING.slice(0, 2), READ_AT_THE_FIRST_STEP].filter((fact) => read.said.includes(fact));
    assert.deepEqual(leaked, [], '被拒绝的回答里不该有他的进度：\n' + read.said);
    const written = await noteOnboardingStep(door, 'story-bed-guarded', { done: ONBOARDING[3], next: ONBOARDING[3], left: [] }, owner);
    assert.equal(written.isError, true, '写上他的名字去改他的进度，平台要拒绝：\n' + written.said);
    const restarted = await restartOnboarding(door, 'story-bed-guarded', owner);
    assert.equal(restarted.isError, true, '写上他的名字去把他的进度清掉，平台要拒绝：\n' + restarted.said);
    // Without his name too: whatever the colleague's own calls do, what the owner is told afterwards is what he left.
    await noteOnboardingStep(door, 'story-bed-guarded', { done: ONBOARDING[3], next: ONBOARDING[3], left: [] });
    await restartOnboarding(door, 'story-bed-guarded');
    await platform.reconnect(owner);
    const again = await askOnboarding(platform.door(owner), 'story-bed-guarded');
    assert.equal(again.isError, false, again.said);
    const now = standing(again.text);
    assert.deepEqual(
      lacking({
        '前两步还是做完的': now.finished.includes(ONBOARDING[0]) && now.finished.includes(ONBOARDING[1]),
        '第四步没有被别人记成做完': !now.finished.includes(ONBOARDING[3]),
        '还是从第三步接着做': now.goesOn.includes(ONBOARDING[2]),
      }),
      [],
      '别的成员动过以后，他再问，组件说的是：\n' + again.text,
    );
  });
});

// S11-10, and who holds the progress. The progress is one record of one environment name in the component; the page says the onboarding
// "接着做，不从头来" for the person who stopped, and that the environment is his (S11-12). Two things happen to the person's progress that
// are not his own doing: an administrator clears it (the component lets an administrator reset), and another member notes progress under
// the same environment name first, before anybody has registered it. In neither case may the person be refused his own progress.
test('S11-10 初始化做到一半断了，重新打开以后接着做：管理员把他的进度清掉以后，他自己仍然读得到、记得下，接着做不被拒绝', QUICK, async () => {
  await withOnboarding(async (platform) => {
    const owner = person('synthetic-owner');
    const administrator = person('synthetic-administrator', { admin: true });
    await twoStepsDone(platform, owner, 'story-bed-cleared');
    // Whether the administrator may clear it is not what is asked; what he does must not turn the member away from his own progress.
    await restartOnboarding(platform.door(administrator), 'story-bed-cleared');
    await platform.reconnect(owner);
    const read = await askOnboarding(platform.door(owner), 'story-bed-cleared');
    assert.equal(read.isError, false, '管理员动过他的进度以后，他自己读它被拒绝：\n' + read.said);
    const noted = await noteOnboardingStep(platform.door(owner), 'story-bed-cleared', { done: ONBOARDING[0], next: ONBOARDING[1], left: ONBOARDING.slice(1) });
    assert.equal(noted.isError, false, '管理员动过他的进度以后，他自己记下做完的一步被拒绝：\n' + noted.said);
    await platform.reconnect(owner);
    const again = await askOnboarding(platform.door(owner), 'story-bed-cleared');
    assert.equal(again.isError, false, again.said);
    const now = standing(again.text);
    assert.deepEqual(
      lacking({
        ['说明第一步（' + ONBOARDING[0] + '）已经做完']: now.finished.includes(ONBOARDING[0]),
        ['说明从第二步（' + ONBOARDING[1] + '）接着做']: now.goesOn.includes(ONBOARDING[1]),
      }),
      [],
      '他重新记下第一步以后，重新连上，组件说的是：\n' + again.text,
    );
  });
});

test('S11-10 初始化做到一半断了，重新打开以后接着做：别的成员先用同一个环境名记过进度（环境还没有人登记），他自己接入这套环境，他的进度照样记得下来、读得回来，读到的不是别人的', QUICK, async () => {
  await withOnboarding(async (platform) => {
    const earlier = person('synthetic-colleague');
    const owner = person('synthetic-owner');
    const theirs = '192.0.2.99';
    const first = await noteOnboardingStep(platform.door(earlier), 'story-bed-same-name', { done: ONBOARDING[0], next: ONBOARDING[1], left: ONBOARDING.slice(1), read: { jump_host: theirs } });
    assert.equal(first.isError, false, 'setup: 别的成员记下他自己的一步：\n' + first.said);
    const noted = await noteOnboardingStep(platform.door(owner), 'story-bed-same-name', { done: ONBOARDING[0], next: ONBOARDING[1], left: ONBOARDING.slice(1), read: { jump_host: READ_AT_THE_FIRST_STEP } });
    assert.equal(noted.isError, false, '别的成员先用了这个环境名，他自己记下做完的一步被拒绝：\n' + noted.said);
    await platform.reconnect(owner);
    const told = await askOnboarding(platform.door(owner), 'story-bed-same-name');
    assert.equal(told.isError, false, '别的成员先用了这个环境名，他自己重新连上读自己的进度被拒绝：\n' + told.said);
    const now = standing(told.text);
    assert.deepEqual(
      lacking({
        ['说明第一步（' + ONBOARDING[0] + '）已经做完']: now.finished.includes(ONBOARDING[0]),
        ['说明从第二步（' + ONBOARDING[1] + '）接着做']: now.goesOn.includes(ONBOARDING[1]),
        '读到的是他自己第一步读到的跳板机地址': told.said.includes(READ_AT_THE_FIRST_STEP),
        '没有读到别的成员读到的东西': !told.said.includes(theirs),
      }),
      [],
      '重新连上以后，组件说的是：\n' + told.text,
    );
  });
});

// S11-11  The jump host cannot reach the Internet, so the program cannot be installed there.
// Target: Circle uses its own ssh and copies the program from his computer to the jump host with scp, then installs it. Writing this
// way into the prompt for the model is enough; no feature is built for it. The compile skill's rule that forbade the terminal is
// let go for the jump host; the device verification still goes only through the Hub.
// The text is what a member's model reads: the compile workflow's skill file and its delivery notes, read through get_nodes.
let compileTexts: Promise<{ skill: string; delivery: string }> | null = null;
const compileSkillTexts = () =>
  (compileTexts ??= (async () => {
    const circle = await dw.world.mcp(await memberOf(dw, 'synthetic-skill-reader'));
    const [skill, delivery] = [await readPackText(circle, 'case-compile'), await readPackText(circle, 'case-compile', 'tools/delivery.md')];
    assert.equal(skill.isError, false, 'setup: the member reads the compile skill:\n' + skill.text);
    assert.equal(delivery.isError, false, 'setup: the member reads the delivery notes of the compile skill:\n' + delivery.text);
    return { skill: skill.text, delivery: delivery.text };
  })());

const FORBIDS = /禁止|严禁|不得|不许|不准|不能|不可|不要|绝不|\b(?:forbid|prohibit|never|don't|do not|cannot|must not)\b/i;
const TERMINAL = /终端|ssh|telnet|terminal_connect/i;
const JUMP_HOST = /跳板机|jump[\s-]?host/i;
const promptSegments = (said: string): string[] => said.split(/(?:\n|[；。;]|\.(?=\s|$))/).map((piece) => piece.trim()).filter((piece) => piece !== '');

test('S11-11 跳板机不能上外网，程序装不上：给大模型的提示不再禁止用终端连跳板机，并且明确说可以用自带的 ssh 连它', SLOW, async () => {
  const texts = await compileSkillTexts();
  for (const [file, text] of Object.entries(texts)) {
    const forbidding = promptSegments(text).filter((piece) => FORBIDS.test(piece) && TERMINAL.test(piece) && JUMP_HOST.test(piece));
    assert.deepEqual(forbidding, [], file + ' 里还有禁止用终端连跳板机的话');
  }
  assert.ok(
    promptSegments(texts.skill).some((piece) => JUMP_HOST.test(piece) && TERMINAL.test(piece) && /允许|可以|可使用|可用|由 Circle 用|allowed|can\b/i.test(piece) && !FORBIDS.test(piece)),
    '编译 skill 没有说可以用终端（自带的 ssh）连跳板机：\n' + promptSegments(texts.skill).filter((piece) => TERMINAL.test(piece)).join('\n'),
  );
});

test('S11-11 跳板机不能上外网，程序装不上：给大模型的提示写明用自带的 ssh，把程序从他的电脑用 scp 传到跳板机上再装', SLOW, async () => {
  const { skill } = await compileSkillTexts();
  const route = promptSegments(skill).filter((piece) => /scp/i.test(piece));
  assert.ok(route.length > 0, '编译 skill 里没有提到 scp');
  assert.deepEqual(
    lacking({
      '跳板机没有外网时才这样做': route.some((piece) => /无外网|没有外网|不能上外网|不能连外网|上不了外网|离线|no internet|offline/i.test(piece)),
      '用自带的 ssh': route.some((piece) => /ssh/i.test(piece)),
      '把程序从他的电脑传出去': route.some((piece) => /本机|他的电脑|成员的电脑|成员电脑|使用者的电脑|本地电脑|local machine/i.test(piece)),
      '传到跳板机': route.some((piece) => JUMP_HOST.test(piece)),
      '传过去以后装上': route.some((piece) => /安装|装上|装好|install/i.test(piece)),
    }),
    [],
    '编译 skill 里讲 scp 的话没有说全：\n' + route.join('\n'),
  );
});

test('S11-11 上机验证仍然经 Hub 核对以后才做：给大模型的提示放开了跳板机，没有放开在设备上直接跑正式的上机验证', SLOW, async () => {
  const { skill, delivery } = await compileSkillTexts();
  for (const [file, text] of Object.entries({ skill, delivery })) {
    assert.ok(
      promptSegments(text).some((piece) => /设备|上机|device|test execution/i.test(piece) && /绕过 ?Hub|仅经 ?Hub|只经 ?Hub|只能经 ?Hub|必须经 ?Hub|bypass Hub|only (?:via|through) Hub/i.test(piece)),
      file + ' 里没有写明测试执行只能经 Hub',
    );
  }
});

// ---------------------------------------------------------------------------------------------------------------- S11-12
// Target: when the onboarding is done the environment is his; by default only he can use it. To let a colleague use it, step 14.
// The scene is what an administrator did before the member came: the verification program of the environment, an executor disabled
// and with no devices at the address of the gateway that stands for the devices (declareProgramBed). The member registers the
// environment himself, through the component the Hub hosts, naming that address and the devices the gateway knows; the Hub binds it
// (decision 202): it makes the environment's inventory document and its executor, and gives the executor to him. So the environment
// is registered to his name, the administrator's lease list shows him as its owner, and he books it without anybody assigning him
// anything, by his own act. Nobody else was given it, and nobody can make it theirs by writing its name.
// Whether another member cannot see or book it before it is shared with him is step 14's case 1 (tests/story/step-14-sharing.test.ts:
// "S14-1 ... before it is shared he cannot see this environment in search", "S14-1 ... before it is shared he cannot book it and nothing is held"), not repeated here.

/** The owner registers an environment; an administrator, the owner and a colleague who has the workflow and was not given it look at it. */
let ownedScene: Promise<{
  rig: Awaited<ReturnType<typeof declareProgramBed>>;
  owner: Awaited<ReturnType<typeof memberOf>>;
  registered: Told;
  rows: Awaited<ReturnType<typeof leaseRows>>;
  adminSees: Awaited<ReturnType<typeof search>>;
  colleagueSees: Awaited<ReturnType<typeof search>>;
  colleagueBooks: Told;
  ownerBooks: Told;
}> | null = null;
function owned() {
  ownedScene ??= (async () => {
    const rig = await declareProgramBed(dw, 'owned');
    const owner = await memberOf(dw, 'synthetic-owner');
    const colleague = await memberOf(dw, 'synthetic-colleague');
    const [a, b, admin] = [await dw.world.mcp(owner), await dw.world.mcp(colleague), await dw.world.mcp(dw.world.hub.admin)];
    const registered = await register(dw, owner, rig);
    const rows = await leaseRows(dw, rig);
    const adminSees = await search(admin, rig.inventory);
    const colleagueSees = await search(b, rig.inventory);
    const colleagueBooks = await acquire(b, rig.inventory, rig.bed, WHOLE_BED);
    // Whatever the colleague got is given back, so that what the owner can do with his own environment is read on its own.
    if (!colleagueBooks.isError) await release(b, rig.inventory, colleagueBooks.run!);
    const ownerBooks = await acquire(a, rig.inventory, rig.bed, WHOLE_BED);
    return { rig, owner, registered, rows, adminSees, colleagueSees, colleagueBooks, ownerBooks };
  })();
  return ownedScene;
}

test('S11-12 初始化完成以后这套环境归他：登记到他名下，管理员在租约表里看到这套环境的所有者是他（今天已有）', SLOW, async () => {
  const s = await owned();
  assert.equal(s.registered.isError, false, '他把清单里的环境登记到自己名下：\n' + s.registered.said);
  assert.ok(s.rows.some((row) => row.owner === s.owner.user.name), '租约表里这套环境的所有者是他：\n' + JSON.stringify(s.rows));
});

test('S11-12 登记到他名下以后，他自己不用任何人分配就订得到这套环境（今天已有）', SLOW, async () => {
  const s = await owned();
  assert.equal(s.ownerBooks.isError, false, '所有者订自己的环境：\n' + s.ownerBooks.said);
});

test('S11-12 登记到他名下的环境，管理员看得到（搜索里列出它）（今天已有）', SLOW, async () => {
  const s = await owned();
  assert.equal(s.adminSees.isError, false, s.adminSees.said);
  assert.ok(s.adminSees.beds.some((row) => row.bed === s.rig.bed), '管理员的搜索列出 ' + s.rig.bed + '：\n' + s.adminSees.said);
});

test('S11-12 登记到他名下以后，别的普通成员（没有被分享这套环境）订它：搜索里看不到它，或者被拒绝，回答写明这套环境是谁的、要找谁分享', SLOW, async (t) => {
  const s = await owned();
  const listed = s.colleagueSees.beds.some((row) => row.bed === s.rig.bed);
  if (!listed) {
    t.diagnostic('搜索里已经看不到这套环境，没有要解释的拒绝（"搜索看不到" 由 step-14-sharing 的 S14-1 断言）');
    return;
  }
  assert.equal(s.colleagueBooks.isError, true, '搜索仍然列出这套环境，那么没有被分享的同事订它，必须被拒绝：\n' + s.colleagueBooks.said);
  assert.deepEqual(
    lacks(s.colleagueBooks.said, { ['这套环境是谁的（' + s.owner.user.name + '）']: new RegExp(s.owner.user.name), '要找他分享': /分享/ }),
    [],
    '被拒绝的回答没有说明这些事实。同事看到的回答：\n' + s.colleagueBooks.said,
  );
});

// Target: the new component registers the environment under his name: the inventory and the registration of the booking
// environment are his to make, not the administrator's (the test-bed tests above only enter an environment the administrator has put
// in the inventory), and by default only he uses it.
// What these tests do: a member who is not an administrator adds a new environment (what Circle read from the jump host and the
// devices) through the component's bed/register; the component records him as its owner and user; a colleague who has the workflow
// sees and books nothing of it until it is shared. The component does not know a member by anything but the identity a call states
// (support/platform-precheck.ts): the last three tests make a colleague state the owner's name, or an administrator's, and say what
// the page implies, that this is refused.

// A colleague who has the workflow and was not given the environment, and the owner's own door.
async function ownedByMember(platform: Platform, tag: string) {
  const owner = person('synthetic-owner');
  const colleague = person('synthetic-colleague');
  const bed = 'story-bed-' + tag;
  const registered = await registerBed(platform.door(owner), inventoryOf(bed), { identity: NEEDED });
  assert.equal(registered.isError, false, 'setup: the member registers the environment he onboarded:\n' + registered.said);
  return { owner, colleague, bed, ownerDoor: platform.door(owner), colleagueDoor: platform.door(colleague) };
}

test('S11-12 初始化完成以后，新环境由他自己（不是管理员）加进 Hub：他不是管理员，一次登记就成功，清单和上机验证的登记都不用管理员做，回答写明登记在他名下', QUICK, async () => {
  await withPlatform(async (platform) => {
    const owner = person('synthetic-owner');
    assert.equal(owner.admin, false, 'setup: he is not an administrator');
    const registered = await registerBed(platform.door(owner), inventoryOf('story-bed-his-own'), { identity: NEEDED });
    assert.equal(registered.isError, false, '普通成员自己登记新环境，该成功：\n' + registered.said);
    assert.deepEqual(lacks(registered.said, { ['登记在他名下（' + owner.name + '）']: new RegExp(escaped(owner.name)) }), [], '成员看到的回答：\n' + registered.said);
  });
});

test('S11-12 初始化完成以后新环境的所有者和使用人是他：列表里写着它是他的，不用任何人分配，他自己就订得到', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { owner, bed, ownerDoor } = await ownedByMember(platform, 'his-use');
    assert.deepEqual((await listBeds(ownerDoor)).beds.map((listed) => [listed.bed, listed.owner]), [[bed, owner.name]], '列表里这套环境的所有者是他');
    const booked = await acquireBed(ownerDoor, bed);
    assert.equal(booked.isError, false, '他自己订自己的环境，不用任何人分配：\n' + booked.said);
    assert.deepEqual((await listBeds(ownerDoor)).beds.map((listed) => listed.heldBy), [owner.name], '订下以后占着它的是他');
  });
});

test('S11-12 初始化完成以后默认只有他能用：别的成员（没有被分享）的列表里看不到这套环境', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { colleagueDoor } = await ownedByMember(platform, 'only-him-list');
    assert.deepEqual((await listBeds(colleagueDoor)).beds, [], '没有分享给同事，他的列表里不该有这套环境');
  });
});

test('S11-12 初始化完成以后默认只有他能用：别的成员订它被拒绝，什么也没占下，回答写明这套环境是谁的、要找谁分享', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { owner, bed, ownerDoor, colleagueDoor } = await ownedByMember(platform, 'only-him-book');
    const tried = await acquireBed(colleagueDoor, bed);
    assert.equal(tried.isError, true, '没有分享给同事，他订不了：\n' + tried.said);
    assert.deepEqual(
      lacks(tried.said, { ['这套环境是谁的（' + owner.name + '）']: new RegExp(escaped(owner.name)), 要找他分享: /分享/ }),
      [],
      '被拒绝的回答没有说明这些事实。同事看到的回答：\n' + tried.said,
    );
    assert.deepEqual((await listBeds(ownerDoor)).beds.map((listed) => listed.heldBy), [null], '被拒绝以后什么也没占下');
  });
});

// Who is calling is the credential a member's Circle connects with. The page says the environment is his and by default only he
// can use it, so a member who also states another name in a call (the owner's, or an administrator's) must be refused.
test('S11-12 初始化完成以后默认只有他能用：别的成员在调用里写成所有者的名字去订，也要被拒绝', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { owner, bed, ownerDoor, colleagueDoor } = await ownedByMember(platform, 'names-the-owner');
    const tried = await acquireBed(colleagueDoor, bed, { stating: owner });
    assert.equal(tried.isError, true, '同事在调用里写了所有者的名字，环境就订给他了：\n' + tried.said);
    assert.deepEqual((await listBeds(ownerDoor)).beds.map((listed) => listed.heldBy), [null], '环境不该被别人用所有者的名义占下');
  });
});

test('S11-12 初始化完成以后默认只有他能用：别的成员在调用里自称管理员去订，也要被拒绝', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { colleague, bed, ownerDoor, colleagueDoor } = await ownedByMember(platform, 'claims-admin');
    const tried = await acquireBed(colleagueDoor, bed, { stating: { ...colleague, admin: true } });
    assert.equal(tried.isError, true, '同事在调用里自称管理员，环境就订给他了：\n' + tried.said);
    assert.deepEqual((await listBeds(ownerDoor)).beds.map((listed) => listed.heldBy), [null], '环境不该被自称管理员的人占下');
  });
});

test('S11-12 初始化完成以后这套环境归他：别的成员在调用里写他的名字，不能把一套环境登记成他的', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { owner, ownerDoor, colleagueDoor } = await ownedByMember(platform, 'names-the-owner-on-register');
    const tried = await registerBed(colleagueDoor, inventoryOf('story-bed-not-his'), { identity: NEEDED, stating: owner });
    assert.equal(tried.isError, true, '同事在调用里写了他的名字，一套环境就登记到他名下了：\n' + tried.said);
    assert.equal((await listBeds(ownerDoor)).beds.some((listed) => listed.bed === 'story-bed-not-his'), false, '他从没登记过的环境出现在他名下');
  });
});


// ---------------------------------------------------------------------------------------------------------------- S11-13
// Target (授权): an environment that is not his and was not shared with him, or a device somebody holds: whatever Circle's approval
// setting is, Circle stops first and says whose it is and who holds it. The Hub's part is to refuse what he then tries (reading a
// device, asking how a command is written, forcing a release, putting work on the devices, entering the environment under his
// name) and to say whose the environment is and who holds it. The setting itself is Circle's.
// Today: all of it is refused (the device is not asked, nothing is sent, the hold stays), but the refusal says neither whose the
// environment is nor who holds it.
// The scene is the one of S11-12: the administrator registered only the verification program of the environment; the owner registered
// the environment himself through the component and let a colleague use it (the component shares by assigning the executor the Hub made).

/** An environment one member owns and another holds; a third member, who owns nothing of it and was not given it, tries everything. */
let foreignScene: Promise<{
  rig: Awaited<ReturnType<typeof declareProgramBed>>;
  owner: Awaited<ReturnType<typeof memberOf>>;
  holder: Awaited<ReturnType<typeof memberOf>>;
  outsider: Awaited<ReturnType<typeof memberOf>>;
  read: Told;
  ask: Told;
  force: Told;
  holdsAfterForce: Array<string | null>;
  registration: Told;
  dispatch: { run: string | null; jobs: string[]; said: string };
  linesAskedOfDevices: string[];
  sentToDevices: number;
}> | null = null;
function foreign() {
  foreignScene ??= (async () => {
    const rig = await declareProgramBed(dw, 'foreign');
    const owner = await memberOf(dw, 'synthetic-bed-owner');
    const holder = await memberOf(dw, 'synthetic-bed-holder');
    const outsider = await memberOf(dw, 'synthetic-outsider');
    const [c, b] = [await dw.world.mcp(holder), await dw.world.mcp(outsider)];
    const registered = await register(dw, owner, rig);
    assert.equal(registered.isError, false, 'setup: the owner registers the environment:\n' + registered.said);
    const shared = await shareBed(dw, owner, rig, holder);
    assert.equal(shared.isError, false, 'setup: the owner lets the colleague use it:\n' + shared.said);
    const held = await acquire(c, rig.inventory, rig.bed, WHOLE_BED);
    assert.equal(held.isError, false, 'setup: the colleague the environment was given to books it:\n' + held.said);
    const booking = held.run!;
    // The outsider knows the run that holds the devices (a search tells every member that much) and tries every move with it.
    const read = await readDevice(b, rig.inventory, { booking, device: DUT0, line: PEERS_LINE });
    const ask = await askDevice(b, rig.inventory, { booking, device: DUT0, line: ASKED_LINE });
    const force = await forceRelease(b, rig.inventory, rig.bed, '占着不放，我要用');
    const holdsAfterForce = (await leaseRows(dw, rig)).filter((row) => row.holder !== null).map((row) => row.holder);
    const registration = await register(dw, outsider, rig);
    const install = await startInstall(dw, b, rig, booking);
    const submitted = await install.submit();
    await install.settle();
    return {
      rig,
      owner,
      holder,
      outsider,
      read,
      ask,
      force,
      holdsAfterForce,
      registration,
      dispatch: { run: install.run, jobs: submitted.jobs, said: install.run === null ? install.started.said : [install.started.said, submitted.said].join('\n') },
      linesAskedOfDevices: rig.gateway.lines(),
      sentToDevices: rig.gateway.sent(),
    };
  })();
  return foreignScene;
}

// That a member who does not hold a device is refused before the gateway is reached, when he reads it or asks it, is asserted by
// tests/acceptance/61-device-read.test.ts and 60-device-help.test.ts ("whoever does not hold the device is refused before the
// gateway is reached"); the two tests below say it again only as the first thing they look at, and then ask for the words.

test('S11-13 环境不在他名下、也没有分享给他，别人正占着：他去读设备输出，被拒绝，回答写明这套环境是谁的、现在谁占着', SLOW, async () => {
  const s = await foreign();
  assert.equal(s.read.isError, true, '读别人占着的设备被拒绝：\n' + s.read.said);
  assert.equal(s.linesAskedOfDevices.includes(PEERS_LINE), false, '设备没有收到他要读的那一行');
  assert.deepEqual(lackingOwnerAndHolder(s.read.said, { owner: s.owner, holder: s.holder }), [], '他看到的回答：\n' + s.read.said);
});

test('S11-13 环境不在他名下、也没有分享给他，别人正占着：他去问设备一条命令怎么写，被拒绝，回答写明这套环境是谁的、现在谁占着', SLOW, async () => {
  const s = await foreign();
  assert.equal(s.ask.isError, true, '问别人占着的设备被拒绝：\n' + s.ask.said);
  assert.equal(s.linesAskedOfDevices.includes(ASKED_LINE), false, '设备没有收到他要问的那一行');
  assert.deepEqual(lackingOwnerAndHolder(s.ask.said, { owner: s.owner, holder: s.holder }), [], '他看到的回答：\n' + s.ask.said);
});

test('S11-13 他去强制释放别人占着的设备：被拒绝，占用不变，回答写明这套环境是谁的、现在谁占着', SLOW, async () => {
  const s = await foreign();
  assert.equal(s.force.isError, true, '强制释放被拒绝：\n' + s.force.said);
  assert.deepEqual(new Set(s.holdsAfterForce), new Set([s.holder.user.name]), '占用不变：设备仍由 ' + s.holder.user.name + ' 占着');
  assert.deepEqual(lackingOwnerAndHolder(s.force.said, { owner: s.owner, holder: s.holder }), [], '他看到的回答：\n' + s.force.said);
});

test('S11-13 他去派发上机：被拒绝，Hub 没有开始任何作业，设备上什么也没发（今天已有）', SLOW, async () => {
  const s = await foreign();
  assert.deepEqual(s.dispatch.jobs, [], 'Hub 没有为他开始任何上机作业：\n' + s.dispatch.said);
  assert.equal(s.sentToDevices, 0, '设备上什么也没发');
});

test('S11-13 他去派发上机被拒绝：回答写明这套环境是谁的、现在谁占着', SLOW, async () => {
  const s = await foreign();
  assert.deepEqual(lackingOwnerAndHolder(s.dispatch.said, { owner: s.owner, holder: s.holder }), [], '他看到的回答：\n' + s.dispatch.said);
});

test('S11-13 他要登记的环境已经登记在同事名下：被拒绝，回答写明这套环境是谁的', SLOW, async () => {
  const s = await foreign();
  assert.equal(s.registration.isError, true, '已经有主人的环境，别人登记不了：\n' + s.registration.said);
  assert.deepEqual(lackingOwnerAndHolder(s.registration.said, { owner: s.owner }), [], '他看到的回答：\n' + s.registration.said);
});

test('S11-13 环境是他自己的，但同事占着：他去读设备输出，被拒绝，回答写明现在谁占着', SLOW, async () => {
  const rig = await declareProgramBed(dw, 'own-held');
  const owner = await memberOf(dw, 'synthetic-own-owner');
  const holder = await memberOf(dw, 'synthetic-own-holder');
  const [a, c] = [await dw.world.mcp(owner), await dw.world.mcp(holder)];
  assert.equal((await register(dw, owner, rig)).isError, false, 'setup: he registers his environment');
  assert.equal((await shareBed(dw, owner, rig, holder)).isError, false, 'setup: he lets the colleague use it');
  const held = await acquire(c, rig.inventory, rig.bed, WHOLE_BED);
  assert.equal(held.isError, false, 'setup: the colleague it was given to books it:\n' + held.said);
  const read = await readDevice(a, rig.inventory, { booking: held.run!, device: DUT0, line: PEERS_LINE });
  assert.equal(read.isError, true, '自己的环境被同事占着，他读设备也被拒绝：\n' + read.said);
  assert.deepEqual(lackingOwnerAndHolder(read.said, { holder }), [], '他看到的回答：\n' + read.said);
  assert.equal(rig.gateway.lines().includes(PEERS_LINE), false, '设备没有收到他要读的那一行');
});


// ---------------------------------------------------------------------------------------------------------------- S11-1, rule 9, what was not read

// "9. When the precheck itself fails, treat the environment as unknown. Do not treat it as a pass." The same rule read for what the check was never given: an item for which the
// call carries nothing to compare against and nothing was read is not shown as fine (the list's own words, part three: "没有对应的
// 查看命令。如实披露「没有对应的查看命令可核对」，不当成干净"), and the answer does not say the environment is ready while items of the
// list were not checked at all (page: "逐项检查这套环境"; part four, rule 2: "在开始之前把缺的东西一次点名").
//
// The component's check before the dispatch has five items that are set against what the call carries: the build the devices show
// against the build to test, the pool of free addresses, whether the executor's rules match the devices, the rules identity the gateway
// shows against the one the registration keeps, and the interface addresses of the registration. The last one is read from what is
// registered; the other four need a reading that comes in the call. The tests below leave the readings out and then put them in.

/** The items of the check before the dispatch that are set against a reading the call carries: the key, and the reading it needs. */
const NEEDS_A_READING = [
  { key: 'bed_device_build', name: '设备上装的版本和要测的版本核对', reading: 'target_build' },
  { key: 'bed_free_ips', name: '测试网段空闲地址池核对', reading: 'free_ip_pool' },
  { key: 'bed_executor_rules_match', name: '执行器规则和设备清单匹配', reading: 'executor_rules_match' },
  { key: 'bed_rules_identity', name: '网关运行器规则身份核对', reading: 'observed_rules_identity_sha256' },
] as const;

/** Every reading those four items need, as Circle hands them in: the build, the free addresses, the match, and both identities. */
const ALL_READINGS = {
  target_build: BUILD,
  free_ip_pool: ['192.0.2.200', '192.0.2.201'],
  executor_rules_match: true,
  expected_rules_identity_sha256: NEEDED,
  observed_rules_identity_sha256: NEEDED,
};

const levelsOf = (heard: Heard): Record<string, string> => Object.fromEntries(NEEDS_A_READING.map(({ key }) => [key, itemOf(heard, key)?.level ?? '（回答里没有这一项）']));

test('S11-1 规矩 9，没读到的不算正常：上机之前的预检查，调用里没有带可以比较的东西（没有要测的版本、没有读到的空闲地址、没有执行器规则的读数、没有网关报出的规则身份），这四项都不写成正常', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'nothing-to-compare');
    const control = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, probe: { bed_probe: ALL_READINGS } });
    assert.deepEqual(Object.values(levelsOf(control)), ['正常', '正常', '正常', '正常'], '对照：带着这四项要比较的读数，它们是正常的：\n' + control.said);
    const checked = await precheckBed(door, bed, { layer: LAYER.beforeDispatch });
    const shownAsFine = NEEDS_A_READING.filter(({ key }) => itemOf(checked, key)?.level === '正常').map(({ key, name }) => name + '（' + key + '）：' + itemOf(checked, key)?.evidence);
    assert.deepEqual(shownAsFine, [], '调用里没有带这几项要比较的读数，什么也没读过，回答却把它们写成正常：\n' + checked.said);
  });
});

test('S11-1 规矩 9，没读到的不算正常：上机之前的预检查，调用里没有带可以比较的东西，回答不说开始可以继续', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'nothing-to-compare-ready');
    const control = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, probe: { bed_probe: ALL_READINGS } });
    assert.equal(readyOf(control), true, '对照：带着要比较的读数，设备读得到、什么也没留下，开始可以继续：\n' + control.said);
    const checked = await precheckBed(door, bed, { layer: LAYER.beforeDispatch });
    assert.notEqual(readyOf(checked), true, '这四项什么也没比较过，回答却说开始可以继续：\n' + checked.said);
  });
});

test('S11-1 规矩 9，没读到的不算正常：每一项各看各的读数，只带了要测的版本，版本这一项是正常的，另外三项仍然不写成正常', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'one-reading');
    const checked = await precheckBed(door, bed, { layer: LAYER.beforeDispatch, probe: { bed_probe: { target_build: BUILD } } });
    const levels = levelsOf(checked);
    assert.equal(levels.bed_device_build, '正常', '对照：带了要测的版本，设备上装的是它，这一项是正常的：\n' + checked.said);
    assert.deepEqual(
      Object.entries(levels).filter(([key, level]) => key !== 'bed_device_build' && level === '正常').map(([key]) => key),
      [],
      '另外三项没有带读数，不该写成正常：\n' + checked.said,
    );
  });
});

/** The nineteen items of the list before the compile, by key (the list's own table, part two). */
const LIST_OF_NINETEEN = [
  'jumphost', 'framework_mirror', 'framework_projection', 'excel_template', 'excel_contract', 'command_tree', 'projection_catalog_freshness',
  'criterion_manual_anchors', 'spec_active', 'footprints', 'manual_cli', 'manual_sync_state', 'manual_catalog', 'manual_backfill_receipt',
  'markdown', 'device_env', 'serial_reset_channel', 'web_terminal_env', 'result_channel',
] as const;
/** The ten items of the list that read the knowledge of the product (the commands, the manuals, the spec, the files): another component's. */
const OF_THE_KNOWLEDGE = LIST_OF_NINETEEN.filter((key) => !['jumphost', 'framework_mirror', 'framework_projection', 'excel_template', 'excel_contract', 'device_env', 'serial_reset_channel', 'web_terminal_env', 'result_channel'].includes(key));
/** What the other component says of its ten items when it has checked them and they are in order. */
const knowledgeChecked = OF_THE_KNOWLEDGE.map((key) => ({
  key,
  title_zh: '合成：产品知识的一项（' + key + '）',
  owner_component: 'knowledge_flow',
  severity: '正常',
  remediation_kind: 'notify_only',
  evidence: '合成：已检查，没有问题',
  next_action: '无需处理',
}));

test('S11-1 规矩 9，没读到的不算正常：开编译之前的预检查，清单里还有项根本没有检查过（命令树、手册、规格书这十项），回答不说开始可以继续', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'list-not-all-checked');
    const everything = await precheckBed(door, bed, { jumpHost: JUMP_OK, serialResetConfigured: true, probe: { extra_findings: knowledgeChecked } });
    const missingFrom = (heard: Heard): string[] => LIST_OF_NINETEEN.filter((key) => !itemsOf(heard).some((item) => item.key === key));
    assert.deepEqual(missingFrom(everything), [], '对照：十九项都检查过、都在回答里：\n' + everything.said);
    assert.equal(readyOf(everything), true, '对照：十九项都检查过、都没有问题，开始可以继续：\n' + everything.said);
    const checked = await precheckBed(door, bed, { jumpHost: JUMP_OK, serialResetConfigured: true });
    const unchecked = missingFrom(checked);
    assert.ok(unchecked.length > 0 ? readyOf(checked) !== true : true, '清单里有 ' + unchecked.length + ' 项根本没有检查过（' + unchecked.join('、') + '），回答却说开始可以继续：\n' + checked.said);
  });
});

test('S11-1 规矩 9，没读到的不算正常：调用里没有带跳板机的读数（账号、密钥、主机密钥确认），跳板机凭据这一项不写成正常，回答说环境未知，开始不放行', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'jump-host-not-read');
    const control = await precheckBed(door, bed, { jumpHost: JUMP_OK });
    assert.equal(itemOf(control, ITEM.jumpHost)?.level, '正常', '对照：带着跳板机的读数，这一项是正常的：\n' + control.said);
    const checked = await precheckBed(door, bed, {});
    assert.notEqual(itemOf(checked, ITEM.jumpHost)?.level ?? '正常', '正常', '没有带跳板机的读数，这一项不该是正常的：\n' + checked.said);
    assert.equal(readyOf(checked), false, '没有带跳板机的读数，开始不放行：\n' + checked.said);
    assert.deepEqual(lacks(checked.text, { 环境未知: /环境未知/ }), [], '回答要说环境未知：\n' + checked.text);
  });
});

/** The four checks of a workbook that Circle makes before the work goes to the devices, and the reading each hands in. */
const WORKBOOK_CHECKS = [
  { key: 'test_commands_non_empty', reading: 'test_commands_non_empty' },
  { key: 'device_keys_bound', reading: 'device_keys_bound' },
  { key: 'variables_resolved', reading: 'variables_resolved' },
  { key: 'cleanup_paired', reading: 'cleanup_paired' },
] as const;

test('S11-1 规矩 9，没读到的不算正常：上机之前核对工作簿，调用里什么也没带，四项工作簿检查都不写成正常，开始不放行', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'workbook-not-checked');
    const control = await precheckBed(door, bed, { layer: LAYER.workbook, probe: { workbook_probe: { test_commands_non_empty: true, device_keys_bound: true, variables_resolved: true, cleanup_paired: true } } });
    assert.equal(readyOf(control), true, '对照：四项检查都做过、都没有问题，开始可以继续：\n' + control.said);
    const checked = await precheckBed(door, bed, { layer: LAYER.workbook });
    const fine = WORKBOOK_CHECKS.filter(({ key }) => itemOf(checked, key)?.level === '正常').map(({ key }) => key);
    assert.deepEqual(fine, [], '什么也没核对过，回答却把这几项写成正常：\n' + checked.said);
    assert.notEqual(readyOf(checked), true, '什么也没核对过，回答却说开始可以继续：\n' + checked.said);
  });
});

test('S11-1 规矩 9，没读到的不算正常：上机之前核对工作簿，每一项各看各的读数，只带了测试命令这一项，另外三项仍然不写成正常', QUICK, async () => {
  await withPlatform(async (platform) => {
    const { door, bed } = await ownerWithBed(platform, 'workbook-one-check');
    const checked = await precheckBed(door, bed, { layer: LAYER.workbook, probe: { workbook_probe: { test_commands_non_empty: true } } });
    assert.equal(itemOf(checked, 'test_commands_non_empty')?.level ?? '正常', '正常', '对照：带了这一项的读数，没有问题：\n' + checked.said);
    const fine = WORKBOOK_CHECKS.filter(({ key }) => key !== 'test_commands_non_empty' && itemOf(checked, key)?.level === '正常').map(({ key }) => key);
    assert.deepEqual(fine, [], '另外三项没有带读数，不该写成正常：\n' + checked.said);
  });
});


// ---------------------------------------------------------------------------------------------------------------- S11-12 and S11-13, the name of an environment that is not his

// Target (S11-12): when the onboarding is done the environment is his, and by default only he uses it. Target (S11-13, 授权): an
// environment that is not in his name (or that somebody holds): whatever the approval setting is, Circle stops first and says whose it is
// and who holds it. An environment is not his because he writes its name into a registration.
// What these tests do: a member who was never given an environment writes its name into the registration of the component, with devices
// of his own invention (support/hosted-component.ts runs the whole attempt once for each kind of environment, and the step-14 file reads
// the rest of it: what he then gives away). The administrator onboarded the environment (its inventory and its booking environment) and
// gave it to a colleague; in the second kind he also registered it under his own name in the lease table, in the third a member did.

let environmentsLab: Promise<Lab> | null = null;
const labOf = (): Promise<Lab> => (environmentsLab ??= openLab());
after(async () => {
  await (await environmentsLab?.catch(() => undefined))?.close();
});
const attempts = new Map<NotHis, Promise<Takeover>>();
const attemptOf = (kind: NotHis): Promise<Takeover> => {
  let found = attempts.get(kind);
  if (found === undefined) attempts.set(kind, (found = labOf().then((lab) => attemptToTake(lab, kind, 's11-not-his'))));
  return found;
};

for (const { kind, what } of NOT_HIS) {
  test('S11-13 ' + what + '，他从没有被分配过：他拿这套环境的名字去登记，设备是他自己编的，被拒绝，回答写明这套环境是谁的', SLOW, async () => {
    const w = await attemptOf(kind);
    assert.equal(w.before.isError, false, 'setup: 管理员分配的同事订得到这套环境：\n' + w.before.said);
    assert.deepEqual(
      lacking({
        '登记被拒绝': w.attempt.isError,
        ['写明这套环境是谁的（' + w.owner.user.name + '）']: w.attempt.said.includes(w.owner.user.name),
      }),
      [],
      stepsOf(w),
    );
  });

  test('S11-12 ' + what + '，他从没有被分配过：他拿它的名字去登记过，这套环境没有变成他的：管理员的租约表里它的所有者不是他，他自己的环境列表里也没有它', SLOW, async () => {
    const w = await attemptOf(kind);
    assert.equal(w.before.isError, false, 'setup: 管理员分配的同事订得到这套环境：\n' + w.before.said);
    assert.deepEqual(
      lacking({
        ['管理员的租约表里它的所有者不是他（' + w.m.user.name + '）']: !w.owners.includes(w.m.user.name),
        '他自己的环境列表里没有它': seenIn(w.mList, w.bed) === undefined,
      }),
      [],
      stepsOf(w),
    );
  });
}

/** An environment one member owns and shared with a colleague who holds it; a third member, who was not given it, tries the component. */
let heldAndForeign = 0;
async function ownedHeldAndForeign() {
  const lab = await labOf();
  const tag = ++heldAndForeign;
  const [owner, holder, outsider] = [
    hostedMember(await lab.world.person('synthetic-s11-13-owner-' + tag)),
    hostedMember(await lab.world.person('synthetic-s11-13-holder-' + tag)),
    hostedMember(await lab.world.person('synthetic-s11-13-outsider-' + tag)),
  ];
  const bed = 's11-13-held-' + tag;
  const mine = await openHosted(lab.world.hub, owner);
  assert.equal((await mine.register(hostedInventory(bed))).isError, false, 'setup: 主人登记环境');
  assert.equal((await mine.share(bed, 'user', holder.id)).isError, false, 'setup: 主人把环境分享给同事');
  const held = await (await openHosted(lab.world.hub, holder)).acquire(bed);
  assert.equal(held.isError, false, 'setup: 同事占着它：\n' + held.said);
  return { lab, owner, holder, outsider, bed, mine, theirs: await openHosted(lab.world.hub, outsider) };
}
const namesOwnerAndHolder = (said: string, w: { owner: { name: string }; holder: { name: string } }): string[] =>
  lacks(said, { ['这套环境是谁的（' + w.owner.name + '）']: new RegExp(escaped(w.owner.name)), ['现在谁占着（' + w.holder.name + '）']: new RegExp(escaped(w.holder.name)) });

test('S11-13 环境不在他名下、也没有分享给他，别人正占着：他经 Hub 自带的组件去占用，被拒绝，回答写明这套环境是谁的、现在谁占着', SLOW, async () => {
  const w = await ownedHeldAndForeign();
  const told = await w.theirs.acquire(w.bed);
  assert.equal(told.isError, true, '没分享给他的环境他占用不了：\n' + told.said);
  assert.deepEqual(namesOwnerAndHolder(told.said, w), [], '他看到的回答：\n' + told.said);
  assert.equal(seenIn(await w.mine.list(), w.bed)?.holder, w.holder.name, '占用不变');
});

test('S11-13 他经 Hub 自带的组件去强制释放别人占着的环境：被拒绝，占用不变，回答写明这套环境是谁的、现在谁占着', SLOW, async () => {
  const w = await ownedHeldAndForeign();
  const told = await w.theirs.forceRelease(w.bed, '占着不放，我要用', true);
  assert.equal(told.isError, true, '强制释放被拒绝：\n' + told.said);
  assert.equal(seenIn(await w.mine.list(), w.bed)?.holder, w.holder.name, '占用不变：环境仍由 ' + w.holder.name + ' 占着');
  assert.deepEqual(namesOwnerAndHolder(told.said, w), [], '他看到的回答：\n' + told.said);
});

test('S11-12 对照：他自己新搭的环境，名字没有人用过：经 Hub 自带的组件登记，登记成功，管理员的租约表里它的所有者是他，他的列表里写着是他的，默认只有他能用，同事看不到也订不了', SLOW, async () => {
  const lab = await labOf();
  const [m, colleague] = [hostedMember(await lab.world.person('synthetic-s11-12-m')), hostedMember(await lab.world.person('synthetic-s11-12-colleague'))];
  const bed = 's11-12-his-own';
  const his = await openHosted(lab.world.hub, m);
  const registered = await his.register(hostedInventory(bed));
  assert.equal(registered.isError, false, '他登记自己搭的环境：\n' + registered.said);
  assert.deepEqual(lacks(registered.said, { ['登记在他名下（' + m.name + '）']: new RegExp(escaped(m.name)) }), [], '成员看到的回答：\n' + registered.said);
  const owners = await leaseOwnersOf(lab.world, lab.admin, bed);
  assert.ok(owners.includes(m.name), '管理员的租约表里这套环境的所有者是他（' + m.name + '）：' + owners.join('、'));
  assert.equal(seenIn(await his.list(), bed)?.owner, m.name, '他的列表里写着它是他的');
  assert.equal((await his.acquire(bed)).isError, false, '他自己不用任何人分配就订得到');
  const theirs = await openHosted(lab.world.hub, colleague);
  assert.equal(seenIn(await theirs.list(), bed), undefined, '同事看不到');
  assert.equal((await theirs.acquire(bed)).isError, true, '同事订不了');
});
