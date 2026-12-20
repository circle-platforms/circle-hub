// Story step 13, "再编一次": the same mind map compiled again after a few of its cases changed, after the ones that did not run were
// mended, and when the way into the device has changed in the meantime. Written from the owner's target page, not from the code, and
// only through Circle's own doors (see step 12 and support/compile.ts, which holds every call that depends on how a compile is
// opened, handed in, dispatched or read).
//
// S13-3 (a new version of the compile pack: Circle takes it without asking) is tested in tests/story/step-05-packs.test.ts.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-13-recompile.test.ts
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import {
  COMPILE_SKIP, GOOD_STEP, autoids, closeCompileBed, mindmapOf, openCompileBed, standardCases,
  type Compile, type CompileBed, type Delivery, type Job, type Verification,
} from './support/compile.ts';

const skip = COMPILE_SKIP;
let bed: CompileBed;

before(async () => {
  if (!skip) bed = await openCompileBed();
}, { timeout: 300_000 });
beforeEach(async () => {
  if (!skip) await bed.tidy();
}, { timeout: 120_000 });
after(async () => {
  await closeCompileBed();
});

const T = { skip, timeout: 290_000 } as const;
const jobWords = (job: Job): string => JSON.stringify([job.missing_facts, job.member_missing_facts, job.next_action, ...(job.rows ?? []).map((row) => [row.missing_fact, row.missing_facts, row.next_action])]);
/** The step that makes the second version of a changed case: another valid command of the synthetic product. */
const CHANGED_STEP = 'widget health interval pool-b 30';

// ================================================================ S13-1: only a few original cases changed

/** Version 1 of a mind map of three cases compiled and verified; version 2 changes the second case only, and is compiled and verified. */
interface Changed {
  ids: string[];
  first: Compile;
  second: Compile;
  /** What start_run offers for the recomposition of the second version when it says it continues the first one's recomposition. */
  recomposeOffers: Array<readonly [string, boolean]>;
  firstJob: Job;
  secondVerification: Verification;
  secondJob: Job;
  sends: string[][];
}
let changedStory: Promise<Changed> | null = null;
function changed(): Promise<Changed> {
  changedStory ??= (async () => {
    const ids = autoids(3);
    const version1 = standardCases(ids);
    const version2 = version1.map((one, k) => (k === 1 ? { ...one, step: CHANGED_STEP } : one));
    const booked = await bed.book();
    try {
      const first = await bed.startCompile({ cases: version1, booking: booked.run });
      await bed.handIn(first);
      const firstJob = await bed.settle(await bed.verify(first));
      const before = bed.gateway.submissions.length;
      // the second version says which compile it is a new version of: the recomposition and the plans continue the first ones
      const client = await bed.connect(bed.member);
      const upload = await client.upload(mindmapOf(version2), 'synthetic-cases-v2.json');
      const continued = await client.call('start_run', { pack: 'recompose', product: bed.product.names[0], build: bed.site.RELEASED, predecessor: first.recomposition!.run, inputs: { subject: { reference: upload } } });
      const recomposeOffers = (continued.out.run?.items ?? []).map((item) => [item.id, item.reuse !== undefined] as const);
      const second = await bed.startCompile({ cases: version2, booking: booked.run, predecessor: first.planRun });
      assert.ok(second.planRun, '第二版开得出来：' + JSON.stringify(second.started.errors));
      await bed.handIn(second, { [ids[1]]: { step: CHANGED_STEP } });
      const secondVerification = await bed.verify(second);
      const secondJob = await bed.settle(secondVerification);
      return { ids, first, second, recomposeOffers, firstJob, secondVerification, secondJob, sends: bed.gateway.submissions.slice(before).map((one) => one.ids) };
    } finally {
      await bed.release(booked.run);
    }
  })();
  return changedStory;
}

test('S13-1 同一张脑图只改了几条原始用例：用例重组这一步，没改的沿用上次核对正确的结果，只有改过的那条要重新重组', T, async () => {
  const s = await changed();
  const offers = s.recomposeOffers;
  assert.equal(offers.length, 3);
  assert.deepEqual(offers, [['n/case-0', true], ['n/case-1', false], ['n/case-2', true]], '没改的两条给出沿用的记录，改过的那条没有：' + JSON.stringify(offers));
});

test('S13-1 同一张脑图只改了几条原始用例：脚本编写这一步，没改的沿用上次的计划，只有改过的那条要重新写', T, async () => {
  const s = await changed();
  const offers = (s.second.started.run?.items ?? []).map((item) => [item.id, item.reuse !== undefined] as const);
  assert.deepEqual(offers, [['synthetic-map:case-0', true], ['synthetic-map:case-1', false], ['synthetic-map:case-2', true]], '没改的两条沿用，改过的那条没有：' + JSON.stringify(offers));
});

test('S13-1 同一张脑图只改了几条原始用例：上机验证只重做改过的那条，没改的沿用上次的结果，不重新上机', T, async () => {
  const s = await changed();
  assert.deepEqual(s.firstJob.items, s.ids, '第一版三条都上了机');
  assert.deepEqual(s.sends, [[s.ids[1]]], '第二版只有改过的这一条发到设备上：' + JSON.stringify(s.sends));
});

// ================================================================ S13-2: the ones that did not run were mended

/** A mind map of three cases of which the middle one failed on the device; then its original case is mended and only it is compiled again. */
interface Mended {
  ids: string[];
  version2: ReturnType<typeof standardCases>;
  first: Compile;
  firstJob: Job;
  volume: Verification;
  supplementJob: Job;
  supplement: Compile;
  sendsOfSupplement: string[][];
  combined: Delivery;
}
let mendedStory: Promise<Mended> | null = null;
function mended(): Promise<Mended> {
  mendedStory ??= (async () => {
    const ids = autoids(3);
    const version1 = standardCases(ids);
    const version2 = version1.map((one, k) => (k === 1 ? { ...one, step: CHANGED_STEP, title: '改好的原始用例' } : one));
    bed.gateway.behaviour.verdict.set(ids[1], 'bad');
    bed.gateway.behaviour.log.set(ids[1], 'ERROR: pool-a: interval not applied');
    const booked = await bed.book();
    try {
      const first = await bed.startCompile({ cases: version1, booking: booked.run });
      await bed.handIn(first);
      const firstVerification = await bed.verify(first);
      const firstJob = await bed.settle(firstVerification);
      // the two that passed are verified again alone, as the volume to deliver
      const volumeCompile = await bed.startCompile({ cases: version1, booking: booked.run, exclude: [ids[1]], reuse: first, predecessor: first.planRun });
      await bed.handIn(volumeCompile);
      const volume = await bed.verify(volumeCompile);
      await bed.settle(volume);
      // he mended the original case; the device would pass it now: only that case is compiled again
      bed.gateway.behaviour.verdict.delete(ids[1]);
      const before = bed.gateway.submissions.length;
      const supplement = await bed.startCompile({ cases: version2, booking: booked.run, autoid: ids[1] });
      await bed.handIn(supplement);
      const supplementVerification = await bed.verify(supplement);
      const supplementJob = await bed.settle(supplementVerification);
      const sendsOfSupplement = bed.gateway.submissions.slice(before).map((one) => one.ids);
      const combined = await bed.deliver(first, [firstVerification.run, volume.run, supplementVerification.run], {});
      return { ids, version2, first, firstJob, volume, supplementJob, supplement, sendsOfSupplement, combined };
    } finally {
      await bed.release(booked.run).catch(() => undefined);
    }
  })();
  return mendedStory;
}

test('S13-2 上次没跑通的一条他改好了原始用例：点名这一条，只补编这一条，上机的也只有这一条', T, async () => {
  const s = await mended();
  assert.equal(s.firstJob.rows?.find((row) => row.item === s.ids[1])?.verdict, 'fail', '上次这一条没跑通');
  assert.deepEqual([...s.supplement.items.keys()], [s.ids[1]], '只补编这一条');
  assert.deepEqual(s.sendsOfSupplement, [[s.ids[1]]], '发到设备上的只有这一条');
  assert.equal(s.supplementJob.rows?.[0]?.verdict, 'pass', '改好以后跑通了');
});

test('S13-2 上次没跑通的一条他改好了原始用例：补编的结果并进上次的交付，一份交付里三条都是已交付', T, async () => {
  const s = await mended();
  assert.equal(s.combined.code, 0, '并成一份交付：' + s.combined.stderr.slice(0, 600) + JSON.stringify(s.combined.out.hints));
  assert.deepEqual(s.combined.summary?.totals, { cases: 3, accepted: 3, failed: 0, unsettled: 0, unrun: 0 }, JSON.stringify(s.combined.summary?.totals));
});

// ================================================================ S13-6: the way into the device has changed

/** One case verified while the device refuses its login, and again after the credentials are mended; and while the whole gateway cannot be reached. */
interface Locked {
  compile: Compile;
  refused: { verification: Verification; job: Job };
  after: { job: Job; sends: number };
  unreachable: { job: Job; sends: number; recovered: Job; recoveredSends: number };
}
let lockedStory: Promise<Locked> | null = null;
function locked(): Promise<Locked> {
  lockedStory ??= (async () => {
    const cases = standardCases(autoids(2));
    const booked = await bed.book();
    try {
      const compile = await bed.startCompile({ cases, booking: booked.run, autoid: cases[0].autoid });
      await bed.handIn(compile);
      // the password of one device changed
      bed.gateway.behaviour.loginRefused.add(1);
      const verification = await bed.verify(compile);
      const refused = { verification, job: await bed.settle(verification) };
      // he updates it: Circle goes on with the very same verification, nothing is compiled again
      bed.gateway.behaviour.loginRefused.clear();
      const before = bed.gateway.submissions.length;
      await bed.progress(verification);
      const job = await bed.settle(verification);
      const afterwards = { job, sends: bed.gateway.submissions.length - before };
      // the password of the jump host changed: the gateway cannot be reached at all
      const another = await bed.startCompile({ cases, booking: booked.run, autoid: cases[1].autoid });
      await bed.handIn(another);
      bed.gateway.behaviour.down = true;
      const beforeDown = bed.gateway.submissions.length;
      const downVerification = await bed.verify(another);
      const downJob = await bed.settle(downVerification);
      const sends = bed.gateway.submissions.length - beforeDown;
      // M1: the service restarts and the member resumes the verification it never received.
      bed.gateway.behaviour.down = false;
      const beforeRestart = bed.gateway.submissions.length;
      await bed.progress(downVerification);
      const unreachable = { job: downJob, sends, recovered: await bed.settle(downVerification), recoveredSends: bed.gateway.submissions.length - beforeRestart };
      return { compile, refused, after: afterwards, unreachable };
    } finally {
      bed.gateway.behaviour.down = false;
      await bed.release(booked.run).catch(() => undefined);
    }
  })();
  return lockedStory;
}

test('S13-6 设备的密码后来改了：上机前发现登不上，不发，说明是哪一台设备', T, async () => {
  const s = await locked();
  assert.equal(s.refused.job.outcome, 'not_dispatched', '没有发到设备上：' + s.refused.job.outcome);
  assert.ok(jobWords(s.refused.job).includes('dut1'), '写明是哪一台：' + jobWords(s.refused.job).slice(0, 600));
});

test('S13-6 跳板机的密码后来改了：上机前发现登不上，不发，说明是哪一台（哪个测试环境的跳板机）', T, async () => {
  const s = await locked();
  assert.equal(s.unreachable.job.outcome, 'not_dispatched', '没有发到设备上：' + s.unreachable.job.outcome);
  assert.ok(jobWords(s.unreachable.job).includes('bed-a'), '写明是哪一个测试环境的跳板机：' + jobWords(s.unreachable.job).slice(0, 600));
});

test('S13-6 他更新了密码以后继续：还是同一次上机验证，不用重新编译，发到设备上一次', T, async () => {
  const s = await locked();
  assert.equal(s.after.job.outcome, 'effective', '更新以后接着做完了：' + s.after.job.outcome);
  assert.equal(s.after.sends, 1, '发到设备上一次');
});


// M1, 2026-12-20: the gateway service stopped and was restarted. The story exercises the Hub's recovery path; the service unit itself
// is tested in the gateway repository.
test('S13-6 跳板机服务恢复后继续同一次测试执行', T, async () => {
  const { unreachable } = await locked();
  assert.deepEqual([unreachable.job.outcome, unreachable.sends], ['not_dispatched', 0]);
  assert.deepEqual([unreachable.recovered.outcome, unreachable.recoveredSends], ['effective', 1]);
  assert.equal(unreachable.recovered.verification_run, unreachable.job.verification_run);
  assert.equal(unreachable.recovered.plan_run, unreachable.job.plan_run);
  assert.equal(unreachable.recovered.rows?.[0]?.verdict, 'pass');
});
