// Story step 11, "Circle 完成初始化，并占用这套环境": the Hub's side of onboarding a test environment and taking it into use.
// Written from the owner's target page, not from the code, and only through the doors a member's Circle and the administrator
// have today (support/s10-11.ts is the one place that knows them). Every test name starts with its case number; the tests of a
// case are in the order of the target.
//
//   S11-1   the environment is checked before a compile starts (live tests for the three points of the target, and the nine rules
//           of the checks the reference system makes, as todo)
//   S11-2   the program for device verification is already installed on a ready-made environment   (todo)
//   S11-3   somebody else's system also runs on that environment                                    (todo)
//   S11-4   the jump host cannot be logged in to                      Circle's side, not written here
//   S11-5   the jump host works, one device cannot be reached         Circle's side, not written here
//   S11-6   what is read from the devices differs from what is asked (todo)
//   S11-7   the devices hold configuration left from before            (todo)
//   S11-8   risky commands follow Circle's approval setting            Circle's side, not written here
//   S11-9   the passwords of the jump host and the devices             Circle's side, not written here
//   S11-10  the onboarding broke off halfway                            (todo)
//   S11-11  the jump host has no Internet: copy the program with scp   (todo)
//   S11-12  whose the environment is when the onboarding is done       (live tests and one todo)
//   S11-13  the environment is not his, or somebody holds it           (live tests)
//
// The new automation environment MCP component of the target (its interface is not fixed yet) is what S11-1's rules and S11-2,
// 3, 6, 7, 10 and 11 wait for: each is a test.todo that says so, with the expected effect in the comment above it.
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
  startInstall,
  type DeviceWorld,
  type InstallAttempt,
  type Told,
} from './support/s10-11.ts';
import { lacks } from './support/story-hub.ts';

/** A hang is caught by the test's own timeout: a scene is a Hub of its own database with devices behind a loopback gateway. */
const SLOW = { timeout: 300_000 } as const;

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
// component is built to follow them; each is a todo until its interface is fixed, with the rule as the list words it.

// "1. 预检只读：不写盘，不同步，不部署，不清理。修复是另一步。"
// Expected effect: a check changes nothing on the environment, in the Hub's records beyond the check's own record, and in
// what is installed; it fixes nothing. Fixing is a separate step the member agrees to.
test.todo('S11-1 等自动化环境管理组件的设计定下来：规矩 1，预检只读：不写盘，不同步，不部署，不清理，修复是另一步');

// "2. 在开始之前把缺的东西一次点名，不让人走到中途才撞上。"
// Expected effect: every missing thing of the environment is named before the compile starts (the live tests above hold this
// for the devices; the rule holds it for every item of the list).
test.todo('S11-1 等自动化环境管理组件的设计定下来：规矩 2，在开始之前把缺的东西一次点名，不让人走到中途才撞上');

// "3. 每一项有稳定的 key、中文名、级别、证据和建议。级别只有四种：严重问题、警告、提示、正常。"
// Expected effect: every item of the report has a key that never changes, a Chinese name, a level that is one of the four, the
// evidence it was judged from and a suggestion; no item has another level.
test.todo('S11-1 等自动化环境管理组件的设计定下来：规矩 3，每一项有稳定的 key、中文名、级别、证据和建议，级别只有四种：严重问题、警告、提示、正常');

// "4. 分三类处理：能自动修的自己修，修不好才拒绝开始；自动补不了的只有对外连接这一类，要人处理；其余只提醒，不拦。"
// Expected effect: an item that can be fixed by itself is fixed and only refuses the start when the fix fails; an item that cannot
// be made up (only the connections to the outside: the jump host, the result channel) asks for a person; the rest only warns and
// does not stop the start.
test.todo('S11-1 等自动化环境管理组件的设计定下来：规矩 4，分三类处理：能自动修的自己修，修不好才拒绝开始；自动补不了的只有对外连接这一类，要人处理；其余只提醒，不拦');

// "5. 说了「会自动修」的，就必须真有那个修复动作。（参考系统）用一张登记表把「能自动修的项」和「在哪里修」一一对上，并用测试守住。"
// (The list names the reference system here.)
// Expected effect: a table pairs every item that says it fixes itself with the action that fixes it, and a test fails when an item
// says "fixes itself" and has no action.
test.todo('S11-1 等自动化环境管理组件的设计定下来：规矩 5，说了「会自动修」的，就必须真有那个修复动作，一张登记表把能自动修的项和在哪里修一一对上，并用测试守住');

// "6. 失败时的建议必须是能直接执行的动作，不能只说方向。"
// Expected effect: the suggestion of a failed item is an action that can be carried out as it stands (a command, a thing to
// change and where), never only a direction such as "check the network".
test.todo('S11-1 等自动化环境管理组件的设计定下来：规矩 6，失败时的建议必须是能直接执行的动作，不能只说方向');

// "7. 不回显异常的自由文字，因为里面可能有路径和凭据；只给结构化的类型和身份。"
// Expected effect: an exception's own text never reaches the member (it may hold paths and credentials); the report carries the
// kind of failure and the identity of what failed, in fixed words.
test.todo('S11-1 等自动化环境管理组件的设计定下来：规矩 7，不回显异常的自由文字，因为里面可能有路径和凭据；只给结构化的类型和身份');

// "8. 屏幕上的每个词只有一处定义。内部的叫法不上屏。"
// Expected effect: each word the member reads has one definition in one place; no internal name (a key, a pointer, an identifier of
// the Hub) appears on the screen.
test.todo('S11-1 等自动化环境管理组件的设计定下来：规矩 8，屏幕上的每个词只有一处定义，内部的叫法不上屏');

// "9. 预检器自己出错，按「环境未知」处理，不当成通过。"
// Expected effect: when the check itself fails (not the environment), the report says the environment is unknown and the start is
// not allowed on the strength of it; an error of the checker is never read as a pass.
test.todo('S11-1 等自动化环境管理组件的设计定下来：规矩 9，预检器自己出错，按「环境未知」处理，不当成通过');

// ---------------------------------------------------------------------------------------------------------------- S11-2 to S11-3

// S11-2  A ready-made environment, with the device verification program already installed on it.
// Target: Circle first looks at whether that program's version suits. If it does, Circle uses it as it is. If it does not, Circle
// says so first, then upgrades it.
// Expected effect: when an environment is added, the component reads the version of the installed program and compares it with
// the version the Hub's workflows need. Equal or newer enough: nothing is installed and the answer says that it is used as it is.
// Too old: the answer says which version is there and which is needed before anything is changed; the upgrade is a second step.
test.todo('S11-2 等自动化环境管理组件的设计定下来：接入的现成环境上已经装着上机验证用的程序，版本合适就直接用，不装也不改任何东西');
test.todo('S11-2 等自动化环境管理组件的设计定下来：接入的现成环境上的程序版本不合适，先说明现有的版本和需要的版本，再升级');

// S11-3  Another system also runs on that ready-made environment.
// Target: Circle first says what it sees running there and touches nothing of the other people's. He decides whether the
// onboarding goes on.
// Expected effect: the answer lists what runs on the environment that is not the Hub's (by what the component can read, not by a
// guess at names); it changes nothing there; the onboarding does not go on until he says so.
test.todo('S11-3 等自动化环境管理组件的设计定下来：现成环境还有别的系统在用，先说明看到什么在运行，不动别人的东西');
test.todo('S11-3 等自动化环境管理组件的设计定下来：看到别人的系统在运行时，要不要继续接入由他决定，他没有决定之前不继续');

// ---------------------------------------------------------------------------------------------------------------- S11-6, S11-7

// S11-6  What is read from the devices differs from what is asked (a device missing, a wrong version, an address clash).
// Target: the differences are listed. He decides: change the environment, or go on with what is registered, and then fewer of
// the original cases can be compiled.
// Expected effect: each difference names the device and the item (a missing device, the version found against the one asked, the
// clashing address and the device that has it). Nothing is registered until he decides. Choosing to go on registers what was read
// and the answer says which original cases can no longer be compiled.
test.todo('S11-6 等自动化环境管理组件的设计定下来：读到的设备和要求不一致（少一台，版本不对，地址冲突），逐条列出差别，写明是哪台设备、哪一项');
test.todo('S11-6 等自动化环境管理组件的设计定下来：差别列出以后由他决定：改环境，或者按现有的登记继续（能编的原始用例会少一些，说明少了哪些）');

// S11-7  Configuration left on the devices from before.
// Target: Circle first says what is to be cleared. After he agrees, it clears the devices to a clean state.
// Expected effect: the check names, per device, what it found that is not the baseline; nothing is cleared before he agrees; after
// he agrees, exactly what was named is cleared and the check, read again, finds the devices clean. Risky commands (restart, clear
// the configuration) follow Circle's approval setting (case 8, Circle's side).
test.todo('S11-7 等自动化环境管理组件的设计定下来：设备上有以前留下的配置，先说明要清掉哪些，他同意之前什么也不清');
test.todo('S11-7 等自动化环境管理组件的设计定下来：他同意以后，把说明过的配置清到干净的状态，再读一次确认干净');

// ---------------------------------------------------------------------------------------------------------------- S11-10, S11-11

// S11-10  The onboarding broke off halfway (Circle was closed, or the network went).
// Target: after it is opened again the onboarding goes on from where it stopped, not from the start.
// Expected effect: the component keeps what the onboarding has done (which steps are finished, what was read); asked again for the
// same environment, it does not repeat a finished step and says where it goes on.
test.todo('S11-10 等自动化环境管理组件的设计定下来：初始化做到一半断了（Circle 关了，或者网络断了），重新打开以后接着做，不从头来');

// S11-11  The jump host cannot reach the Internet, so the program cannot be installed there.
// Target: Circle uses its own ssh and copies the program from his computer to the jump host with scp, then installs it. Writing this
// way into the prompt for the model is enough; no feature is built for it.
// Expected effect: the text the Hub gives the model for the onboarding (the compile workflow's skill, and the Hub's documentation
// skill) does not forbid the model to connect to the jump host from the terminal, and says what to do when the jump host has no
// Internet: copy the program with scp from his own computer, install it, and check the version afterwards. Today the compile
// workflow's skill forbids connecting to a device from the terminal; that is the sentence to let go (for the jump host).
test.todo('S11-11 等自动化环境管理组件的设计定下来：跳板机不能上外网，程序装不上，给大模型的提示写明用自带的 ssh 把程序从他的电脑用 scp 传到跳板机上再装，也不再禁止用终端连跳板机');

// ---------------------------------------------------------------------------------------------------------------- S11-12
// Target: when the onboarding is done the environment is his; by default only he can use it. To let a colleague use it, step 14.
// Today: an environment that is already in the Hub's inventory he can enter under his own name (the test-bed workflow's register);
// the inventory and the registration of the booking environment are the administrator's to make.
// Whether another member cannot see or book it before it is shared with him is step 14's case 1 (tests/story/step-14-sharing.test.ts:
// "S14-1 ... 分享之前，他搜索看不到这套环境", "S14-1 ... 分享之前，他订不了这套环境，什么也没占下"), not repeated here.

/** The owner registers an environment; an administrator, the owner and a colleague who has the workflow and was not given it look at it. */
let ownedScene: Promise<{
  rig: Awaited<ReturnType<typeof declareDeviceBed>>;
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
    const rig = await declareDeviceBed(dw, 'owned');
    const owner = await memberOf(dw, 'synthetic-owner');
    const colleague = await memberOf(dw, 'synthetic-colleague');
    const [a, b, admin] = [await dw.world.mcp(owner), await dw.world.mcp(colleague), await dw.world.mcp(dw.world.hub.admin)];
    const registered = await register(a, rig.inventory, rig.bed);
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
// environment are his to make, not the administrator's (today a member only enters an environment the administrator has put in
// the inventory), and by default only he uses it.
// Expected effect: a member who is not an administrator adds a new environment (what Circle read from the jump host and the
// devices) through the component; the component records him as its owner and user; an administrator did not have to do anything;
// a colleague who has the workflow sees and books nothing of it until it is shared.
test.todo('S11-12 等自动化环境管理组件的设计定下来：初始化完成以后，新环境由他自己（不是管理员）加进 Hub：清单和上机验证的登记都不用管理员做，使用人是他，默认只有他能用');

// ---------------------------------------------------------------------------------------------------------------- S11-13
// Target (授权): an environment that is not his and was not shared with him, or a device somebody holds: whatever Circle's approval
// setting is, Circle stops first and says whose it is and who holds it. The Hub's part is to refuse what he then tries (reading a
// device, asking how a command is written, forcing a release, putting work on the devices, entering the environment under his
// name) and to say whose the environment is and who holds it. The setting itself is Circle's.
// Today: all of it is refused (the device is not asked, nothing is sent, the hold stays), but the refusal says neither whose the
// environment is nor who holds it.

/** An environment one member owns and another holds; a third member, who owns nothing of it and was not given it, tries everything. */
let foreignScene: Promise<{
  rig: Awaited<ReturnType<typeof declareDeviceBed>>;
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
    const rig = await declareDeviceBed(dw, 'foreign');
    const owner = await memberOf(dw, 'synthetic-bed-owner');
    const holder = await memberOf(dw, 'synthetic-bed-holder');
    const outsider = await memberOf(dw, 'synthetic-outsider');
    const [a, c, b] = [await dw.world.mcp(owner), await dw.world.mcp(holder), await dw.world.mcp(outsider)];
    const registered = await register(a, rig.inventory, rig.bed);
    assert.equal(registered.isError, false, 'setup: the owner registers the environment:\n' + registered.said);
    await lendBed(dw, rig, holder);
    const held = await acquire(c, rig.inventory, rig.bed, WHOLE_BED);
    assert.equal(held.isError, false, 'setup: the colleague the environment was given to books it:\n' + held.said);
    const booking = held.run!;
    // The outsider knows the run that holds the devices (a search tells every member that much) and tries every move with it.
    const read = await readDevice(b, rig.inventory, { booking, device: DUT0, line: PEERS_LINE });
    const ask = await askDevice(b, rig.inventory, { booking, device: DUT0, line: ASKED_LINE });
    const force = await forceRelease(b, rig.inventory, rig.bed, '占着不放，我要用');
    const holdsAfterForce = (await leaseRows(dw, rig)).filter((row) => row.holder !== null).map((row) => row.holder);
    const registration = await register(b, rig.inventory, rig.bed);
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
  const rig = await declareDeviceBed(dw, 'own-held');
  const owner = await memberOf(dw, 'synthetic-own-owner');
  const holder = await memberOf(dw, 'synthetic-own-holder');
  const [a, c] = [await dw.world.mcp(owner), await dw.world.mcp(holder)];
  assert.equal((await register(a, rig.inventory, rig.bed)).isError, false, 'setup: he registers his environment');
  await lendBed(dw, rig, holder);
  const held = await acquire(c, rig.inventory, rig.bed, WHOLE_BED);
  assert.equal(held.isError, false, 'setup: the colleague it was given to books it:\n' + held.said);
  const read = await readDevice(a, rig.inventory, { booking: held.run!, device: DUT0, line: PEERS_LINE });
  assert.equal(read.isError, true, '自己的环境被同事占着，他读设备也被拒绝：\n' + read.said);
  assert.deepEqual(lackingOwnerAndHolder(read.said, { holder }), [], '他看到的回答：\n' + read.said);
  assert.equal(rig.gateway.lines().includes(PEERS_LINE), false, '设备没有收到他要读的那一行');
});
