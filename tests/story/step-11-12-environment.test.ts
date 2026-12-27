// Story steps 11 and 12 together: the environment a member registers and takes is the environment his compile verifies on.
// Written from the owner's target page, not from the code, and only through public entries: the tools of the automation environment
// component (support/environment-compile.ts is the one place that knows them), the compile pack's own start tool, the tools and calls a
// member's Circle makes to compile, and the administrator's lease list. The page says all test environments are handled by one generic
// component on the Hub (step 09, 已定); that Circle finishes the initialization and takes the environment (step 11), after which it is
// his and only he can use it (S11-12); that the on-device verification of his compile runs and he gets the automation cases (step 12);
// and that in step 09 an environment he may use is picked through the component and the compile starts without asking him (S09-1).
// The member who registers an environment of his own, takes it and compiles on it is followed in
// tests/acceptance/65-member-environment.test.ts; this file has what that one does not ask: the environment a colleague shared with him,
// followed from the component to the verification program, and whose booking the start of a compile takes.
//
// The scene is what an administrator did before the member came (steps 02 to 06): the Hub, which hosts the component itself (at
// <hub url>/components/automation-platform/mcp, called by every member with his own Hub token), the packs, the product, the verification
// program's stand-in and, for the one environment of this file that is to be verified on, the verification program: an executor
// definition, disabled and without devices, at an address of its own (every address reaches the same stand-in). Between the
// registration of the environment and the compile nothing is done by an administrator: the Hub itself binds the environment to the
// program at the address its owner named and, as its own act, publishes the environment's inventory and its own copies of the program's
// documents and derives the executor of that environment and gives it to those who may use it. The members have the two compile workflows and not the booking workflow: taking an
// environment through the component is a run of it with the member as the runner. A test that finds the chain broken says where, with
// the answer the Hub gave, and what the control did: the same compile, in the world of the step-12 tests.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-11-12-environment.test.ts
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import {
  FREE_ENVIRONMENT, JOINED_SKIP, autoids, closeJoined, compileLikeCircle, controlAttempt, openJoined, plainPerson, standardCases,
  type Attempt, type Joined,
} from './support/environment-compile.ts';
import { BED, closeCompileBed, openCompileBed, type CompileBed } from './support/compile.ts';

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

// ================================================================ S09-1: an environment the component lists as his to use

test('S09-1 他挑中占用以后说编译：编译开在这套环境上，不问他，上机验证也在这套环境上做', T, async () => {
  const s = await joined();
  const owner = await s.person('owner');
  const member = await s.person('picker');
  await s.provide(owner, FREE_ENVIRONMENT, { shareWith: [member] });
  const found = await member.desk.match({ build: s.bed.site.RELEASED, devices: { 'load-balancer': 2 } });
  assert.deepEqual(found.beds.filter((seen) => seen.fits === true && seen.holder === null).map((seen) => seen.bed), [FREE_ENVIRONMENT], '准备：组件列出同事分享给他的环境，空闲又合适：' + found.said);
  const taken = await member.desk.acquire(FREE_ENVIRONMENT);
  assert.equal(taken.isError, false, '准备：他占用到了环境：' + taken.said);
  const held = await compileLikeCircle(bed, member.user, standardCases(autoids(2)));
  assert.equal(held.started.asked, false, '开始工具没有问他：' + held.started.said);
  await expect(held.started.code === 0 && held.booking !== null, async () => '他占用了同事分享的环境以后说编译，编译没有开出来。' + stopped(held) + '\n' + (await controlWords()));
  assert.equal(held.booking, taken.booking, '编译用的预订就是他占用环境时拿到的那个');
  assert.ok(held.stoppedAt === null && held.received >= 1, '上机验证在这套环境上做，验证程序的替身收到作业：' + stopped(held) + ' / ' + held.received);
});

// ================================================================ S11-12: a colleague who was not given the environment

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
// The booking workflow is used here to reproduce the same set of lease rows on a synthetic bed. The last step asks the same of a colleague
// who has the booking workflow as well as the compile workflows (plainPerson; the members of the scene have no booking workflow): the
// environment is the one thing he was not given, so that the refusal says something about the environment and not about a workflow he
// lacks. The compile of the member himself on that very booking, just before, is the control.
test('S11-12 开始编译只认持有设备的预订，地址占用不算预订；没分给他的同事拿着他的预订开编译被拒绝，验证程序的替身什么也没收到', T, async (t) => {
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
    assert.equal(implicit.stoppedAt, null, stopped(implicit));
    assert.ok(implicit.received >= 1 && implicit.job?.rows?.every(row => row.verdict === 'pass'));

    const colleague = await plainPerson(bed, 'private-other-three');
    const theirs = await compileLikeCircle(bed, colleague, cases, { booking: current.run });
    t.diagnostic('同事拿着他的预订开编译，开始工具的回答：' + theirs.started.said);
    assert.ok(theirs.started.code !== 0 || theirs.stoppedAt !== null, '同事拿着他的预订开编译，开出来了：' + JSON.stringify(theirs.started));
    assert.equal(theirs.received, 0, '验证程序的替身什么也没收到');
  } finally { await bed.forceRelease('synthetic story cleanup'); }
});
