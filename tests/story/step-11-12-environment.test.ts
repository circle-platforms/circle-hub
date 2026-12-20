// Story steps 11 and 12 together: the environment a member registers and takes is the environment his compile verifies on.
// Written from the owner's target page, not from the code, and only through public entries: the tools of the automation environment
// component (support/environment-compile.ts is the one place that knows them), the compile pack's own start tool, the tools and calls a
// member's Circle makes to compile, and the administrator's lease list. The page says all test environments are handled by one generic
// component on the Hub (step 09, 已定); that Circle finishes the initialization and takes the environment (step 11), after which it is
// his and only he can use it (S11-12); that the on-device verification of his compile runs and he gets the automation cases (step 12);
// and that in step 09 an environment he may use is picked through the component and the compile starts without asking him (S09-1).
// Today these steps are tested one by one: this file follows one member from the component to the verification program.
//
// The scene is what an administrator did before the member came (steps 02 to 06): the Hub, which hosts the component itself (at
// <hub url>/components/automation-platform/mcp, called by every member with his own Hub token), the packs, the product, the verification
// program's stand-in and, for the two environments of this file that are to be verified on, the verification programs: an executor
// definition each, disabled and without devices, at an address of its own (every address reaches the same stand-in). Between the member's
// registration and his compile nothing is done by an administrator: the Hub itself binds his environment to the program at the address
// he named and, as its own act, publishes the environment's inventory and its own copies of the program's documents and derives the
// executor of that environment and gives it to him. The members have the two compile workflows and not the booking workflow: taking an
// environment through the component is a run of it with the member as the runner. A test that finds the chain broken says where, with
// the answer the Hub gave; every such test shows the control first: the same compile, in the world of the step-12 tests, reaches the
// stand-in, so the break is not in the scene.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-11-12-environment.test.ts
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import {
  CONTROL_BED, FREE_ENVIRONMENT, JOINED_SKIP, OWN_ENVIRONMENT, autoids, closeJoined, compileLikeCircle, controlAttempt, openJoined, plainPerson, standardCases,
  type Attempt, type Joined, type Member,
} from './support/environment-compile.ts';
import { BED, closeCompileBed, openCompileBed, type CompileBed } from './support/compile.ts';
import { statesHeld } from './support/platform-beds.ts';

const skip = JOINED_SKIP;
const T = { skip, timeout: 280_000 } as const;
let bed: CompileBed;

before(async () => {
  if (!skip) bed = await openCompileBed();
}, { timeout: 300_000 });
beforeEach(async () => {
  if (!skip) await bed.tidy();
}, { timeout: 120_000 });
after(async () => {
  await closeJoined();
  await closeCompileBed();
});

/** The scene with the component: a commit without the component fails each test that needs it, by itself, saying so. */
const joined = (): Promise<Joined> => openJoined();

/** Asserts a condition; the words of the failure are worked out only when it fails (they may need the control). */
async function expect(condition: boolean, words: () => string | Promise<string>): Promise<void> {
  if (!condition) assert.fail(await words());
}

/** What the control did, in words: a failing test says it first, so that nobody blames the scene. */
async function controlWords(): Promise<string> {
  const control = await controlAttempt(bed);
  return control.stoppedAt === null
    ? '对照：在第 12 步那套管理员登记过的环境上，同一个成员、同样的用例，他用测试环境工作流预订，开始工具接受了他的预订，验证程序的替身收到了 ' + control.received + ' 份作业，作业已经结束。'
    : '对照也没有走通，场景有问题，不是产品的结论：停在「' + control.stoppedAt.step + '」，Hub 的回答：' + control.stoppedAt.said;
}

/** Where an attempt stopped and what the Hub said there. */
const stopped = (attempt: Attempt): string => (attempt.stoppedAt === null ? '没有停' : '停在「' + attempt.stoppedAt.step + '」，回答：' + attempt.stoppedAt.said);

// ================================================================ the control: the world of the step-12 tests

test('S12-主线 对照：同一个成员、同样的用例，在管理员登记过上机验证的环境上，他用测试环境工作流预订、说编译，编译开出来，验证程序的替身收到作业', T, async () => {
  const control = await controlAttempt(bed);
  assert.equal(control.stoppedAt, null, '对照走不通，场景有问题：' + stopped(control));
  assert.ok(control.started.code === 0 && control.started.record?.booking !== undefined, '开始工具接受了他的预订：' + control.started.said);
  assert.ok(control.received >= 1, '验证程序的替身收到了这次的作业：' + control.received);
  assert.ok(control.job !== null && control.job.ended === 'done' && (control.job.rows ?? []).every((row) => row.verdict === 'pass'), '作业结束，每条用例通过：' + JSON.stringify(control.job?.rows));
});

// ================================================================ the member's own environment: the S11 main line and the S12 main line

/** One member registers an environment through the component, takes it, and says compile. */
interface Own {
  maker: Member;
  bedId: string;
  registered: Awaited<ReturnType<Member['desk']['register']>>;
  taken: Awaited<ReturnType<Member['desk']['acquire']>>;
  /** What the Hub's lease table and the leases the Hub shows him say of the devices of the environment after he took it. */
  tableHolders: string[];
  tableRuns: string[];
  shownMine: boolean[];
  attempt: Attempt;
}
let own: Promise<Own> | null = null;
function ownStory(): Promise<Own> {
  own ??= (async () => {
    const s = await joined();
    const maker = await s.person('maker');
    const bedId = OWN_ENVIRONMENT;
    const inventory = s.inventory(bedId);
    const registered = await maker.desk.register(inventory);
    const taken = await maker.desk.acquire(bedId);
    const keys = inventory.devices.map((device) => 'bed/' + bedId + '/' + device.name);
    const table = (await s.holders('bed/' + bedId + '/')).filter((row) => keys.includes(row.key));
    const held = (await s.holdings(maker)).filter((row) => keys.includes(row.key));
    const attempt = await compileLikeCircle(bed, maker.user, standardCases(autoids(2)));
    return { maker, bedId, registered, taken, tableHolders: table.map((row) => row.holder), tableRuns: [...new Set(table.map((row) => row.run))], shownMine: held.map((row) => row.mine), attempt };
  })();
  return own;
}

test('S11-主线 他在组件上登记自己的环境并占用它：回答写明登记在他名下、预订到手，Hub 的租约表和 Hub 给他看的租约里，这套环境的每台设备都是他占着', T, async (t) => {
  const s = await ownStory();
  t.diagnostic('他登记时写的验证程序地址（管理员事先登记的验证程序，场景里验证程序的替身听的地方）：' + (await joined()).addressOf(s.bedId));
  assert.equal(s.registered.isError, false, '他登记环境：' + s.registered.said);
  assert.ok(s.registered.said.includes(s.maker.name), '回答写明登记在他名下：' + s.registered.text);
  assert.equal(s.taken.isError, false, '他占用环境：' + s.taken.said);
  assert.notEqual(s.taken.booking, null, '占用得到一个预订：' + s.taken.said);
  assert.ok(s.tableHolders.length === 6 && s.tableHolders.every((holder) => holder === s.maker.name), 'Hub 的租约表里每台设备都是他占着：' + JSON.stringify(s.tableHolders));
  assert.ok(s.shownMine.length === 6 && s.shownMine.every(Boolean), 'Hub 给他看的租约里，每台设备都写着是他占着的：' + JSON.stringify(s.shownMine));
});

test('S11-主线 他占用以后说编译：开始工具从他占着的环境里找到预订，编译开出来，不问他，中间没有管理员做任何事', T, async () => {
  const s = await ownStory();
  assert.equal(s.taken.isError, false, '准备：他占用到了环境：' + s.taken.said);
  const held = s.attempt;
  assert.equal(held.started.asked, false, '开始工具没有问他选哪个预订：' + held.started.said);
  await expect(
    held.started.code === 0 && held.booking !== null,
    async () => '他占用了环境以后说编译，编译没有开出来。' + stopped(held) + '\n他占着的预订在 Hub 的租约表里是 ' + s.tableRuns.join('、') + '，组件给他的预订号是 ' + s.taken.booking + '。\n' + (await controlWords()),
  );
  assert.ok(s.tableRuns.includes(held.booking!), '编译用的预订就是他占用环境时拿到的那个：' + held.booking + ' 对 ' + s.tableRuns.join('、'));
});

test('S12-主线 编译的上机验证在他占用的这套环境上做：验证程序的替身收到这份作业，Hub 里的作业结束，每条用例通过', T, async () => {
  const s = await ownStory();
  const held = s.attempt;
  await expect(held.stoppedAt === null, async () => '编译走不到上机验证。' + stopped(held) + '\n' + (await controlWords()));
  assert.ok(held.received >= 1, '他登记的这套环境名下的验证程序收到了这份作业：' + held.received);
  assert.ok(held.job !== null && held.job.ended === 'done' && (held.job.rows ?? []).length > 0 && (held.job.rows ?? []).every((row) => row.verdict === 'pass'), '作业结束，每条用例通过：' + JSON.stringify(held.job?.rows));
});

// ================================================================ S09-1: an environment the component lists as his to use

/** A colleague registered two environments and shared both with him; one is held by the colleague. He picks the free one, takes it and says compile. */
interface Shared {
  owner: Member;
  member: Member;
  free: string;
  busy: string;
  listed: string[];
  openFits: string[];
  taken: Awaited<ReturnType<Member['desk']['acquire']>> | null;
  attempt: Attempt | null;
}
let shared: Promise<Shared> | null = null;
function sharedStory(): Promise<Shared> {
  shared ??= (async () => {
    const s = await joined();
    const owner = await s.person('owner');
    const member = await s.person('picker');
    const [free, busy] = [FREE_ENVIRONMENT, 'story-bed-busy'];
    await s.provide(owner, free, { shareWith: [member] });
    await s.provide(owner, busy, { shareWith: [member] });
    const holdsBusy = await owner.desk.acquire(busy);
    assert.equal(holdsBusy.isError, false, '准备：同事占着其中一套：' + holdsBusy.said);
    const found = await member.desk.match({ build: s.bed.site.RELEASED, devices: { 'load-balancer': 2 } });
    const openFits = found.beds.filter((seen) => seen.fits === true && seen.holder === null).map((seen) => seen.bed);
    const pick = openFits[0];
    const taken = pick === undefined ? null : await member.desk.acquire(pick);
    const attempt = taken === null || taken.isError ? null : await compileLikeCircle(bed, member.user, standardCases(autoids(2)));
    return { owner, member, free, busy, listed: found.beds.map((seen) => seen.bed).sort(), openFits, taken, attempt };
  })();
  return shared;
}

test('S09-1 Hub 里已经有他能用的环境（同事登记并分享给他）：组件列出它们，空闲又合适的只有一套，他挑中就占用得到，别人占着的那套不在其中', T, async () => {
  const s = await sharedStory();
  assert.deepEqual(s.listed, [s.busy, s.free].sort(), '组件列出的是分享给他的两套环境');
  assert.deepEqual(s.openFits, [s.free], '空闲又合适的是 ' + s.free + '，别人占着的 ' + s.busy + ' 不在其中');
  assert.ok(s.taken !== null && !s.taken.isError && s.taken.booking !== null, '他挑中的这套占用得到：' + s.taken?.said);
});

test('S09-1 他挑中占用以后说编译：编译开在这套环境上，不问他，上机验证也在这套环境上做', T, async () => {
  const s = await sharedStory();
  assert.ok(s.attempt !== null, '准备：他占用到了环境：' + s.taken?.said);
  const held = s.attempt!;
  assert.equal(held.started.asked, false, '开始工具没有问他：' + held.started.said);
  await expect(held.started.code === 0 && held.booking !== null, async () => '他占用了同事分享的环境以后说编译，编译没有开出来。' + stopped(held) + '\n' + (await controlWords()));
  assert.ok(held.stoppedAt === null && held.received >= 1, '上机验证在这套环境上做，验证程序的替身收到作业：' + stopped(held) + ' / ' + held.received);
});

// ================================================================ S09-2: one view of who holds it

test('S09-2 他占着环境的时候，Hub 的租约表、Hub 给他看的租约和组件说的是同一个持有人；同事问到，写明是谁占着、占了多久', T, async () => {
  const s = await joined();
  const holder = await s.person('holder');
  const colleague = await s.person('colleague-view');
  const id = 'story-bed-view';
  const inventory = await s.provide(holder, id, { shareWith: [colleague] });
  const taken = await holder.desk.acquire(id);
  assert.equal(taken.isError, false, '准备：他占用环境：' + taken.said);
  const since = new Date(String(taken.data.since));
  const keys = inventory.devices.map((device) => 'bed/' + id + '/' + device.name);
  const table = (await s.holders('bed/' + id + '/')).filter((row) => keys.includes(row.key));
  assert.ok(table.length === keys.length && table.every((row) => row.holder === holder.name), 'Hub 的租约表里每台设备都是他占着：' + JSON.stringify(table));
  assert.ok((await s.holdings(holder)).filter((row) => keys.includes(row.key)).every((row) => row.mine), 'Hub 给他看的租约里写着是他占着的');
  const ownList = (await holder.desk.list()).beds.find((seen) => seen.bed === id);
  assert.equal(ownList?.holder, holder.name, '组件对他自己说：占着的是他：' + JSON.stringify(ownList));
  const colleagueList = await colleague.desk.list();
  assert.equal(colleagueList.beds.find((seen) => seen.bed === id)?.holder, holder.name, '组件对同事说：占着的是 ' + holder.name + '：' + colleagueList.said);
  const refused = await colleague.desk.acquire(id);
  assert.equal(refused.isError, true, '同事订不了：' + refused.said);
  assert.ok(refused.said.includes(holder.name), '回答写明是谁占着：' + refused.said);
  assert.ok(statesHeld(refused.said, since, new Date()), '回答写明占了多久或从什么时候起：' + refused.said);
});

/** The member of the step-12 world registers its environment in the component; the compile's own way of booking (the test-bed workflow) takes it. */
interface Booked {
  member: Member;
  run: string;
  /** What the Hub's lease table says of the environment, and what the component says of it, while the booking holds it. */
  tableHolders: string[];
  componentSays: string | null;
}
let booked: Promise<Booked> | null = null;
function bookedStory(): Promise<Booked> {
  booked ??= (async () => {
    const s = await joined();
    const member = s.adopt(bed.member);
    await s.provide(member, CONTROL_BED);
    const taken = await bed.book(bed.member);
    assert.equal(taken.answer.isError, false, '准备：他用测试环境工作流预订这套环境：' + taken.answer.text);
    try {
      const table = await s.holders('bed/' + CONTROL_BED + '/');
      const seen = (await member.desk.list()).beds.find((one) => one.bed === CONTROL_BED);
      return { member, run: taken.run, tableHolders: [...new Set(table.map((row) => row.holder))], componentSays: seen?.holder ?? null };
    } finally {
      await bed.release(taken.run).catch(() => undefined);
    }
  })();
  return booked;
}

test('S09-2 编译自己预订环境的办法（测试环境工作流）占着的环境，组件也写明被占着、是谁占着', T, async () => {
  const s = await bookedStory();
  assert.deepEqual(s.tableHolders, [s.member.name], '准备：Hub 的租约表里，这套环境被他占着');
  assert.equal(s.componentSays, s.member.name, 'Hub 的租约表里这套环境被 ' + s.tableHolders.join('、') + ' 占着，组件的列表里它写的是：' + (s.componentSays ?? '空闲'));
});

// ================================================================ S11-12: a colleague who was not given the environment

/** A colleague has the compile workflows and was not given the environment: what he can do with the environment the member took. */
interface Outsider {
  maker: Member;
  colleague: Member;
  listed: string[];
  taken: Awaited<ReturnType<Member['desk']['acquire']>>;
  compile: Attempt;
}
let outsider: Promise<Outsider> | null = null;
function outsiderStory(): Promise<Outsider> {
  outsider ??= (async () => {
    const s = await joined();
    const maker = await s.person('private-owner');
    const colleague = await s.person('private-other');
    const id = 'story-bed-private';
    await s.provide(maker, id);
    const mine = await maker.desk.acquire(id);
    assert.equal(mine.isError, false, '准备：他占用自己的环境：' + mine.said);
    const listed = (await colleague.desk.list()).beds.map((seen) => seen.bed);
    const taken = await colleague.desk.acquire(id);
    const compile = await compileLikeCircle(bed, colleague.user, standardCases(autoids(2)));
    return { maker, colleague, listed, taken, compile };
  })();
  return outsider;
}

test('S11-12 没分给他的同事：看不到这套环境，占不了它，说编译也开不出来，上机验证什么也没有开，验证程序的替身什么也没收到', T, async (t) => {
  const s = await outsiderStory();
  t.diagnostic('同事占用时得到的回答：' + s.taken.text + '；同事说编译时开始工具的回答：' + s.compile.started.said);
  assert.deepEqual(s.listed, [], '同事的组件列表里没有这套环境');
  assert.equal(s.taken.isError, true, '同事占不了它：' + s.taken.said);
  assert.equal(s.compile.started.code === 0, false, '同事说编译，编译开出来了：' + s.compile.started.said);
  assert.equal(s.compile.verification, null, '没有开出上机验证');
  assert.equal(s.compile.received, 0, '验证程序的替身什么也没收到');
});

test('S11-12 没分给他的同事拿着他占用的预订开编译：被拒绝，验证程序的替身什么也没收到', T, async () => {
  const s = await joined();
  const story = await ownStory();
  const colleague = await s.person('private-other-two');
  // The control inside the test: with this very booking the member's own compile starts. Without it a refusal says nothing.
  await expect(story.attempt.stoppedAt === null, async () => '他自己用同一个预订开编译也开不出来，所以同事被拒绝说明不了什么。' + stopped(story.attempt) + '\n' + (await controlWords()));
  const booking = story.attempt.booking!;
  const theirs = await compileLikeCircle(bed, colleague.user, standardCases(autoids(2)), { booking });
  assert.ok(theirs.started.code !== 0 || theirs.stoppedAt !== null, '同事拿着他的预订开编译，开出来了：' + JSON.stringify(theirs.started));
  assert.equal(theirs.received, 0, '验证程序的替身什么也没收到');
});

test('S11-12 他用测试环境工作流预订了环境，没分给他的同事拿着他的预订开编译：被拒绝，验证程序的替身什么也没收到', T, async (t) => {
  // He has the booking workflow as well as the compile workflows (plainPerson; the members of the scene have no booking workflow): the
  // environment is the one thing he was not given, so that the refusal says something about the environment and not about a workflow he lacks.
  const colleague = await plainPerson(bed, 'private-other-three');
  // the control first: it books and gives back the same environment by itself
  const control = await controlAttempt(bed);
  assert.equal(control.stoppedAt, null, '对照走不通，场景有问题：' + stopped(control));
  const taken = await bed.book(bed.member);
  assert.equal(taken.answer.isError, false, '准备：他预订环境：' + taken.answer.text);
  try {
    const theirs = await compileLikeCircle(bed, colleague, standardCases(autoids(2)), { booking: taken.run });
    t.diagnostic('同事拿着他的预订开编译，开始工具的回答：' + theirs.started.said);
    assert.ok(theirs.started.code !== 0 || theirs.stoppedAt !== null, '同事拿着他的预订开编译，开出来了：' + JSON.stringify(theirs.started));
    assert.equal(theirs.received, 0, '验证程序的替身什么也没收到');
  } finally {
    await bed.release(taken.run).catch(() => undefined);
  }
});

test('S11-12 没分给他的同事在调用里写上他的名字，或者自称管理员，也占不了这套环境：回答是拒绝，Hub 里没有人占着它', T, async () => {
  const s = await joined();
  const maker = await s.person('claimed-owner');
  const colleague = await s.person('claimed-other');
  const id = 'story-bed-claimed';
  await s.provide(maker, id);
  const asOwner = await colleague.desk.acquire(id, { claiming: { member: maker } });
  assert.equal(asOwner.isError, true, '同事在调用里写了他的名字，环境就订给他了：' + asOwner.said);
  const asAdmin = await colleague.desk.acquire(id, { claiming: { member: colleague, admin: true } });
  assert.equal(asAdmin.isError, true, '同事在调用里自称管理员，环境就订给他了：' + asAdmin.said);
  assert.deepEqual((await s.holders('bed/' + id + '/')).map((row) => row.holder), [], 'Hub 的租约表里没有人占着这套环境');
  assert.equal((await maker.desk.list()).beds.find((seen) => seen.bed === id)?.holder, null, '组件的列表里它也是空闲的');
});

// M4, 2026-12-20: the caller released its previous reservation, leaving a later run that held an address only.
// The booking workflow is used here to reproduce the same set of lease rows on a synthetic bed.
test('S11-12 开始编译只认持有设备的预订，地址占用不算预订', T, async () => {
  const previous = await bed.book();
  assert.equal(previous.answer.isError, false, previous.answer.text);
  const client = await bed.connect(bed.member);
  const stray = await client.call('start_run', { pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:bed-topology' } }, predecessor: previous.run, parameters: { action: 'acquire', bed: BED, addresses: { segment: '192.0.2.64/26', count: 1 } } });
  assert.equal(stray.isError, false, stray.text);
  const address = stray.out.run!.run;
  assert.equal((await bed.release(previous.run)).isError, false);
  const addressStillHeld = async () => (await bed.held()).some(row => row.run === address && row.key.includes('/ip/'));
  try {
    assert.ok(await addressStillHeld());
    const cases = standardCases(autoids(2));
    const none = await compileLikeCircle(bed, bed.member, cases);
    assert.deepEqual([none.started.code, none.started.record, none.started.asked], [65, null, false], none.started.said);
    const current = await bed.book();
    assert.equal(current.answer.isError, false, current.answer.text);
    const explicit = await compileLikeCircle(bed, bed.member, cases, { booking: address });
    assert.deepEqual([explicit.started.code, explicit.started.record, explicit.received], [65, null, 0], explicit.started.said);
    assert.ok(explicit.started.said.includes(address) && explicit.started.said.includes(current.run));
    assert.ok(await addressStillHeld());
    const implicit = await compileLikeCircle(bed, bed.member, cases);
    assert.deepEqual([implicit.started.code, implicit.started.record?.booking, implicit.started.asked], [0, current.run, false], implicit.started.said);
    assert.equal(implicit.job?.ended, 'done', stopped(implicit));
    assert.ok(implicit.job?.rows?.every(row => row.verdict === 'pass'));
  } finally { await bed.forceRelease('synthetic story cleanup'); }
});
