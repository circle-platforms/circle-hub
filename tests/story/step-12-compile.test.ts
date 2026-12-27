// Story step 12, "编译和上机验证的过程": what the Hub does and keeps while a member's Circle compiles the original cases of a mind map
// into automated cases and has them verified on a test environment, and the cases of steps 09 and 13 that belong to a compile.
// Written from the owner's target page, not from the code. Only Circle's own doors are used: the MCP tools a member's Circle calls,
// the run-export doors of its local tools, the pack's delivery tool, and the administrator's commands. Every call that depends on how
// a compile is opened, handed in, dispatched or read is in support/compile.ts; the tests state a situation and read an effect.
//
// The Hub calls no model. "Circle edits it itself", "Circle asks him" are Circle's and the model's: here the tests read what the Hub
// checked and why, what it dispatched and recorded, whether the work can go on, what the delivery says, and whether the test
// environment was released. The device is a loopback gateway (compile.ts plays it); the model is a script.
//
// What the owner's page says today and the effect differ in some cases: those tests state the target and fail today; a case with
// no door at all today is a test.todo that names what it waits for.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-12-compile.test.ts
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { ATTRIBUTION_UI } from '../../contracts/generated/vocabulary.ts';
import { requestHttp } from '../acceptance/support/console.ts';
import type { Claim } from '../../contracts/src/claim.ts';
import type { Submission } from '../../contracts/src/submission.ts';
import { recordSha256 } from '../../packs/workflow/case-compile/functions/recomposition.ts';
import { answerStatuses } from '../../packs/workflow/case-compile/functions/answer-statuses.ts';
import { envelopeOf } from '../../packs/workflow/case-compile/functions/envelope.ts';
import { runCompileFlow } from './support/flow.ts';
import { coreModel } from '../../packs/workflow/case-compile/testing/workbook-model.ts';
import DISPATCH from '../../packs/workflow/case-compile/policies/dispatch.json' with { type: 'json' };
import {
  COMPILE_SKIP, GOOD_EXPECTED, GOOD_STEP, OUT_OF_RANGE, PREPARATION, REQUEST_STEP, SPACED_PAGE, SPEC_PAGE, UNKNOWN_COMMAND, autoids, caseCause, clarificationsOf, closeCompileBed, openCompileBed, openMixedVersionCompileBed, standardCases, waitUntil,
  type Compile, type CompileBed, type Delivery, type Job, type Stopped, type SubmitAnswer, type Verification,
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

const T = { skip, timeout: 280_000 } as const;
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Where the Hub put one case of a result: its partition, its reason when it is not delivered, and its requirements. */
function placed(answer: SubmitAnswer, item: string) {
  for (const [partition, rows] of Object.entries(answer.result?.partitions ?? {})) {
    const found = (rows as Array<{ item: string; reason?: string; skip_reason?: string; requirements: Array<{ requirement: string; status: string; unsatisfied_reason?: string; layers: Array<Record<string, unknown>> }> }>).find((row) => row.item === item);
    if (found !== undefined) return { partition, ...found };
  }
  return undefined;
}
const layersOf = (row: NonNullable<ReturnType<typeof placed>>, requirement: string) => row.requirements.find((one) => one.requirement === requirement)?.layers ?? [];
const said = (answer: SubmitAnswer): string => answer.errors.map((error) => error.message + '\n' + (error.fix ?? '')).join('\n');
/** The jobs of a run and what they say to the member, together: statements, missing facts and next steps. */
const jobWords = (job: Job): string => JSON.stringify([job.missing_facts, job.member_missing_facts, job.next_action, ...(job.rows ?? []).map((row) => [row.missing_fact, row.missing_facts, row.next_action])]);

// ================================================================ S12-3: a case the sources cannot decide

/** Four cases, two of which the sources cannot decide: planned, the rest compiled and delivered, the two answered and compiled after. */
interface Ambiguous {
  a: string; b1: string; b2: string; c: string;
  first: Compile;
  planAnswer: SubmitAnswer;
  rest: Compile;
  verification: Verification;
  job: Job;
  delivery: Delivery;
  /** The jobs of the first verification as they were before the two were compiled, and after. */
  rowsBefore: string;
  rowsAfter: string;
  /** The job of the later compile, which has the two alone. */
  supplement: Job;
}
const undecided = (id: string): string => '手册、命令树和设备输出都定不了原始用例 ' + id + ' 的期望该怎么核对';
let ambiguous: Promise<Ambiguous> | null = null;
function ambiguousStory(): Promise<Ambiguous> {
  ambiguous ??= (async () => {
    const [a, b1, b2, c] = autoids(4);
    const cases = standardCases([a, b1, b2, c]);
    const booked = await bed.book();
    const first = await bed.startCompile({ cases, booking: booked.run });
    const planAnswer = await bed.handIn(first, { [b1]: { skip: { missing: undecided(b1) } }, [b2]: { skip: { missing: undecided(b2) } } });
    // the others go on without them: their own plan and verification leave the two out
    const rest = await bed.startCompile({ cases, booking: booked.run, exclude: [b1, b2], reuse: first, predecessor: first.planRun });
    assert.ok(rest.planRun, '其余的照常开始编：' + JSON.stringify(rest.started.errors));
    await bed.handIn(rest);
    const verification = await bed.verify(rest);
    const job = await bed.settle(verification);
    const delivery = await bed.deliver(rest, [verification.run], {});
    const rowsBefore = JSON.stringify((await bed.jobs(verification.run)).map((one) => one.rows));
    // he has answered: only the two are compiled afterwards, on a booking of their own
    await bed.release(booked.run);
    const later = await bed.book();
    assert.equal(later.answer.isError, false, '补编前重新预订：' + later.answer.text);
    const answered = await bed.startCompile({ cases, booking: later.run, exclude: [a, c] });
    await bed.handIn(answered);
    const supplement = await bed.settle(await bed.verify(answered));
    await bed.release(later.run);
    return { a, b1, b2, c, first, planAnswer, rest, verification, job, delivery, rowsBefore, rowsAfter: JSON.stringify((await bed.jobs(verification.run)).map((one) => one.rows)), supplement };
  })();
  return ambiguous;
}

test('S12-3 原始用例有歧义，手册、命令树和设备输出都定不了：这一条被跳过并写明缺什么、问谁，提交照常受理，其余的不受影响', T, async () => {
  const s = await ambiguousStory();
  assert.equal(s.planAnswer.acceptance, 'accepted', '编译没有停下，提交被受理：\n' + said(s.planAnswer));
  for (const id of [s.a, s.c]) {
    const row = placed(s.planAnswer, s.first.items.get(id)!);
    assert.equal(row?.partition, 'accepted', id + ' 照常编：' + JSON.stringify(row));
    assert.equal(row?.requirements.find((one) => one.requirement === 'plan')?.status, 'satisfied');
  }
  for (const id of [s.b1, s.b2]) {
    const skipped = placed(s.planAnswer, s.first.items.get(id)!);
    assert.equal(skipped?.partition, 'pending', '定不了的那条没有编成，列为未完成：' + JSON.stringify(skipped?.partition));
    assert.ok(skipped?.skip_reason?.includes(undecided(id)), '写明缺什么：' + JSON.stringify(skipped?.skip_reason));
    const exits = skipped!.requirements.flatMap((one) => one.layers).map((layer) => layer.exit as { action?: string; audience?: { user?: string } } | undefined).filter((exit) => exit !== undefined);
    assert.ok(exits.length > 0 && exits.every((exit) => exit?.action === 'request' && exit.audience?.user === bed.member.user.id), '问谁：每一项都向使用者发一个请求：' + JSON.stringify(exits));
  }
});

test('S12-3 原始用例有歧义：向使用者发的请求是澄清（问他这条该怎么核对），不是叫编写模型去修复', T, async () => {
  const s = await ambiguousStory();
  for (const id of [s.b1, s.b2]) {
    const skipped = placed(s.planAnswer, s.first.items.get(id)!)!;
    const kinds = skipped.requirements.flatMap((one) => one.layers).map((layer) => (layer.exit as { request_kind?: string } | undefined)?.request_kind);
    assert.ok(kinds.length > 0 && kinds.every((kind) => kind === 'clarification'), id + ' 的请求种类：' + JSON.stringify(kinds));
  }
});

test('S12-3 原始用例有歧义：定不了的几条不拖住别的，其余的照常上机，结果在 Hub 里', T, async () => {
  const s = await ambiguousStory();
  assert.deepEqual(s.job.items.slice().sort(), [s.a, s.c].sort(), '上机的是定得了的两条：' + JSON.stringify(s.job.items));
  assert.deepEqual((s.job.rows ?? []).map((row) => row.verdict), ['pass', 'pass']);
});

test('S12-3 原始用例有歧义：编译结束时，交付里把定不了的几条一起列出来，其余的照常交付', T, async () => {
  const s = await ambiguousStory();
  assert.equal(s.delivery.code, 0, '交付没有被拒绝：' + s.delivery.stderr + JSON.stringify(s.delivery.out.hints));
  assert.deepEqual(s.delivery.summary?.totals, { cases: 4, accepted: 2, failed: 0, unsettled: 0, unrun: 2 }, JSON.stringify(s.delivery.summary?.totals));
  for (const id of [s.b1, s.b2]) assert.equal(caseCause(s.delivery.report ?? '', id), '测试用例写得不明确，需要作者澄清。', (s.delivery.report ?? '').slice(0, 1200));
});

test('S12-3 原始用例有歧义：他回答以后补编，只编这几条，已经交付的结果不动', T, async () => {
  const s = await ambiguousStory();
  assert.deepEqual(s.supplement.items.slice().sort(), [s.b1, s.b2].sort(), '补编只编这两条');
  assert.deepEqual((s.supplement.rows ?? []).map((row) => row.verdict), ['pass', 'pass']);
  assert.equal(s.rowsAfter, s.rowsBefore, '补编以后，已经交付的几条的结果没有变');
});

// The question is asked once, when the compile is over: the closing tool of the compile gathers every question the sources could not
// settle into one list (each with its case, what is missing and who answers) and writes it into the report in one place.
test('S12-3 原始用例有歧义：定不了的问题集中成一次提问，在编译结束时问他一次：一份清单里列全这几条，每条写明缺什么', T, async () => {
  const s = await ambiguousStory();
  const asked = clarificationsOf(s.delivery);
  assert.ok(asked !== null, '编译结束时，答复里没有把定不了的问题集中成一次提问。答复里有：' + Object.keys(s.delivery.out).join('、'));
  assert.deepEqual(asked.map((one) => one.autoid).sort(), [s.b1, s.b2].sort(), '定不了的两条都在这一次提问里，不多也不少：' + JSON.stringify(asked));
  for (const id of [s.b1, s.b2]) assert.ok(asked.find((one) => one.autoid === id)?.missing.includes(undecided(id)), id + ' 写明缺什么：' + JSON.stringify(asked));
});

test('S12-3 原始用例有歧义：集中的这一次提问问的是使用者本人（回答的人是他，不是管理员，也不是别的成员）', T, async () => {
  const s = await ambiguousStory();
  const asked = clarificationsOf(s.delivery);
  assert.ok(asked !== null && asked.length === 2, '先要有集中的这一次提问：' + JSON.stringify(asked));
  assert.deepEqual(asked.map((one) => one.user), [bed.member.user.id, bed.member.user.id], '问的是他：' + JSON.stringify(asked));
});

test('S12-3 原始用例有歧义：delivery.json 里有一处把定不了的几条问题集中写在一起，写明各自缺什么', T, async () => {
  const s = await ambiguousStory();
  const batch = (s.delivery.summary as { clarification_batch?: { questions: Array<{ autoid: string; missing: string }> } } | null)?.clarification_batch;
  assert.deepEqual(batch?.questions.map((one) => [one.autoid, one.missing.includes(undecided(one.autoid))]).sort(), [s.b1, s.b2].map((id) => [id, true]).sort(), JSON.stringify(batch));
});

// ================================================================ S12-4: the automated case is wrong for the Hub's check

/** The plans of two cases handed in again and again: what the Hub answered each time. */
interface Wrong {
  a: string;
  b: string;
  compile: Compile;
  answers: SubmitAnswer[];
}
let wrong: Promise<Wrong> | null = null;
function wrongPlans(): Promise<Wrong> {
  wrong ??= (async () => {
    const [a, b] = autoids(2);
    const booked = await bed.book();
    try {
      const compile = await bed.startCompile({ cases: standardCases([a, b]), booking: booked.run });
      const answers: SubmitAnswer[] = [];
      // 1: a command that is not in the command tree, and a parameter out of range. 2 and 3: the first is still wrong in another way each time; the other is mended.
      answers.push(await bed.handIn(compile, { [a]: { step: UNKNOWN_COMMAND }, [b]: { step: OUT_OF_RANGE } }));
      answers.push(await bed.handIn(compile, { [a]: { step: 'widget health nosuch2 pool-a 60' } }));
      answers.push(await bed.handIn(compile, { [a]: { step: 'widget health nosuch3 pool-a 60' } }));
      return { a, b, compile, answers };
    } finally {
      await bed.release(booked.run);
    }
  })();
  return wrong;
}

test('S12-4 自动化用例里有一条命令不在命令树里：Hub 的核对是错误，写明是第几步的哪个参数、谁来改', T, async () => {
  const { a, compile, answers } = await wrongPlans();
  const row = placed(answers[0], compile.items.get(a)!)!;
  const layers = layersOf(row, 'commands_known');
  assert.ok(layers.some((layer) => layer.verdict === 'fail'), '命令核对是错误（不通过）：' + JSON.stringify(layers));
  assert.ok(row.requirements.find((one) => one.requirement === 'commands_known')?.status === 'unsatisfied');
  const error = answers[0].errors.find((one) => one.item === compile.items.get(a) && one.requirement === 'contract_methods');
  assert.ok(error, '错误指到这一条的这项核对：' + said(answers[0]).slice(0, 600));
  assert.match(error.message, /step 1, argument 1/, '写明是第几步的哪个参数：' + error.message);
  assert.ok(error.message.includes('Next:') && (error.fix ?? '').length > 0, '带着下一步和怎么改：' + error.message);
  assert.ok(layers.some((layer) => layer.attribution === 'producer_error'), '原因归在编写这一方：' + JSON.stringify(layers));
});

test('S12-4 自动化用例里有一个参数超出范围：同样是错误，指到这一条，别的用例不受影响', T, async () => {
  const { b, compile, answers } = await wrongPlans();
  const row = placed(answers[0], compile.items.get(b)!)!;
  const layers = layersOf(row, 'commands_known');
  assert.ok(layers.some((layer) => layer.verdict === 'fail'), '超出范围的参数也是错误：' + JSON.stringify(layers));
  const error = answers[0].errors.find((one) => one.item === compile.items.get(b) && one.requirement === 'contract_methods');
  assert.ok(error, '错误指到这一条：' + said(answers[0]).slice(0, 600));
  assert.match(error.message, /step 1, argument 1/);
});

test('S12-4 改对以后再提交：被接受，这一条的核对全部满足', T, async () => {
  const { b, compile, answers } = await wrongPlans();
  assert.equal(answers[1].acceptance, 'accepted', said(answers[1]).slice(0, 400));
  const row = placed(answers[1], compile.items.get(b)!)!;
  for (const one of ['contract_methods', 'bed_addresses', 'commands_known', 'expected_grounded', 'scenario_kept']) {
    assert.equal(row.requirements.find((r) => r.requirement === one)?.status, 'satisfied', one + ' 改对以后满足：' + JSON.stringify(row.requirements));
  }
});

test('S12-4 有轮数上限：一直改不对，到了上限这一条被标成没编成并带原因，其余的照常进行', T, async () => {
  const { a, b, compile, answers } = await wrongPlans();
  const last = answers[2];
  assert.equal(last.result?.rounds.used, last.result?.rounds.max, '改的次数用到了上限：' + JSON.stringify(last.result?.rounds));
  assert.ok((last.result?.rounds.max ?? 0) > 0);
  const stuck = placed(last, compile.items.get(a)!)!;
  assert.equal(stuck.partition, 'pending', '没编成：' + JSON.stringify(stuck.partition));
  assert.equal(stuck.reason, 'repair_exhausted', '原因是修复轮数用完');
  assert.ok(layersOf(stuck, 'contract_methods').some((layer) => typeof layer.missing === 'string' && layer.missing.length > 0 && (layer.exit as { action?: string } | undefined)?.action === 'request'), '带原因和下一步：' + JSON.stringify(layersOf(stuck, 'contract_methods')));
  const other = placed(last, compile.items.get(b)!)!;
  assert.equal(other.partition, 'accepted', '其余的照常进行');
  assert.equal(other.requirements.find((one) => one.requirement === 'commands_known')?.status, 'satisfied');
  assert.equal(last.errors.find((one) => one.item === compile.items.get(a))?.rounds_left, 0, '提示里剩下的次数是 0');
});

// ================================================================ S12-4 continued: a command that leaves no configuration (decision 226)
test('S12-4 续 不留下配置的命令（级别不在产品声明的配置级别里）不写清理也被接受；配置级别的命令不写清理仍是错误', T, async () => {
  const [a, b] = autoids(2);
  const booked = await bed.book();
  try {
    // The author of the first case wrote the request itself; both plans leave out any cleanup.
    const cases = standardCases([a, b]).map((spec, index) => (index === 0 ? { ...spec, step: REQUEST_STEP } : spec));
    const compile = await bed.startCompile({ cases, booking: booked.run });
    const answer = await bed.handIn(compile, { [a]: { cleanup: false }, [b]: { cleanup: false } });
    const request = placed(answer, compile.items.get(a)!)!;
    assert.equal(request.requirements.find((one) => one.requirement === 'commands_known')?.status, 'satisfied', '发请求的命令不要求逆操作：' + JSON.stringify(layersOf(request, 'commands_known')) + said(answer).slice(0, 600));
    const configured = placed(answer, compile.items.get(b)!)!;
    assert.equal(configured.requirements.find((one) => one.requirement === 'commands_known')?.status, 'unsatisfied', '配置命令没写清理：' + JSON.stringify(layersOf(configured, 'commands_known')));
  } finally {
    await bed.release(booked.run);
  }
});

// ================================================================ the compile that only partly passes (S12-5, 6, 7, 16, 18, 20, 21, 22)

/**
 * One compile of four cases, told once and read many times: one passes; one fails because the automated case was written wrong;
 * one fails because the original case itself is at odds with the manual; one fails because of the device. The client leaves while
 * the job runs and comes back; the passed case is verified again alone as the volume to deliver; the model's notes on the three
 * go to the delivery tool, which also releases the booking this compile took.
 */
interface Mixed {
  pass: string; wrong: string; original: string; device: string;
  first: Compile;
  verification: Verification;
  job: Job;
  /** After the client's connection was closed and a new session of the member handed the verification in again. */
  back: { answer: SubmitAnswer; sends: number };
  volume: Verification;
  volumeJob: Job;
  delivery: Delivery;
  heldAfter: Array<{ key: string }>;
  /** The device output of the failed cases as the member reads it from the Hub, by autoid. */
  deviceOutput: Map<string, string>;
  /** The manual statement the Hub locked for the compile (the command tree entry of the command the cases configure). */
  manual: { reference: string; statement: string };
  /** The workbook the delivery holds (case.xlsx) and what the Hub says about the bytes. */
  delivered: Buffer | null;
  hubHolds: { status: number; same: boolean };
}
const DEVICE_LOG = {
  wrong: 'ERROR: pool-a: interval not applied',
  original: 'ERROR: interval out of range, allowed 1 to 60',
  device: 'ERROR: no answer from the device within 30 seconds',
} as const;
let mixedStory: Promise<Mixed> | null = null;
function mixed(): Promise<Mixed> {
  mixedStory ??= (async () => {
    const [pass, wrong, original, device] = autoids(4);
    const cases = [
      { key: 'p', autoid: pass, title: '通过的用例', step: GOOD_STEP, expected: '合成健康检查生效（通过的用例）' },
      { key: 'w', autoid: wrong, title: '写错的用例', step: GOOD_STEP, expected: '合成健康检查生效（写错的用例）' },
      { key: 'o', autoid: original, title: '原始用例有问题', step: OUT_OF_RANGE, expected: '合成健康检查生效（原始用例有问题）' },
      { key: 'd', autoid: device, title: '设备有问题', step: GOOD_STEP, expected: '合成健康检查生效（设备有问题）' },
    ];
    const behaviour = bed.gateway.behaviour;
    for (const [id, text] of [[wrong, DEVICE_LOG.wrong], [original, DEVICE_LOG.original], [device, DEVICE_LOG.device]] as const) {
      behaviour.verdict.set(id, 'bad');
      behaviour.log.set(id, text);
    }
    const sendsBefore = bed.gateway.submissions.length;
    const booked = await bed.book();
    // the author of the second failed case wrote an interval the manual excludes: the plan can only implement it with a valid one
    const choices = { [original]: { step: GOOD_STEP } };
    const first = await bed.startCompile({ cases, booking: booked.run });
    await bed.handIn(first, choices);
    const verification = await bed.verify(first);
    // the client leaves while the job is still running (the Hub is read through the member's token, not through the client)
    await bed.disconnect(bed.member);
    const job = await bed.settle(verification);
    // a new session of the same member comes back and hands the verification in again
    const returned = await bed.connect(bed.member, 'story-second-session');
    const again = await returned.call('submit_result', verification.sent);
    const back = { answer: again.out, sends: bed.gateway.submissions.length - sendsBefore };
    // the passed case alone, verified as a whole volume
    const volumeCompile = await bed.startCompile({ cases, booking: booked.run, exclude: [wrong, original, device], reuse: first, predecessor: first.planRun });
    await bed.handIn(volumeCompile, choices);
    const volume = await bed.verify(volumeCompile);
    const volumeJob = await bed.settle(volume);
    const knowledge = await requestHttp(bed.world.hub.port, '/run-export/' + first.planRun + '/knowledge', { headers: { authorization: 'Bearer ' + bed.member.token } });
    const node = knowledge.body.split('\n').filter(Boolean).map((line) => JSON.parse(line) as { path?: string; entries?: Array<{ reference: string; statement: string }> }).find((one) => one.path === '/commands/widget/health/interval');
    const manual = { reference: node!.entries![0].reference, statement: node!.entries![0].statement };
    const notes = {
      [wrong]: { round: 1, judged: '模型的判断：自动化用例没有让间隔生效', cause: '间隔没有生效', root_cause: '合成的间隔要重启组件后才生效。', remedy: '由编写模型改写自动化用例后重新上机', evidence: DEVICE_LOG.wrong, attribution: 'producer_error' },
      [original]: { round: 1, judged: '模型的判断：原始用例要的间隔 61 超出手册的范围', remedy: '由作者或使用者裁定原始用例', evidence: DEVICE_LOG.original, attribution: 'author_input', author_conflict: { author: OUT_OF_RANGE, manual: 'arg2:int 1..60', reference: manual.reference } },
      [device]: { round: 1, judged: '模型的判断：设备没有应答', cause: '设备没有应答', remedy: '由使用者联系管理员检查设备', evidence: DEVICE_LOG.device, attribution: 'target_side', defect_candidate: { repro: GOOD_STEP, expected: '合成健康检查生效（设备有问题）', actual: DEVICE_LOG.device } },
    };
    const delivery = await bed.deliver(first, [verification.run, volume.run], notes);
    const heldAfter = await bed.held();
    const deviceOutput = new Map<string, string>();
    for (const row of job.rows ?? []) if (row.evidence?.log !== undefined) deviceOutput.set(row.item, (await bed.read(row.evidence.log)) ?? '');
    const delivered = delivery.files.includes('case.xlsx') ? await readFile(join(delivery.dir, 'case.xlsx')) : null;
    const sha = String(volumeJob.sha256);
    const served = await fetch('http://127.0.0.1:' + bed.world.hub.port + '/run-export/' + volume.run + '/sources/' + sha, { headers: { authorization: 'Bearer ' + bed.member.token } });
    const hubHolds = { status: served.status, same: delivered !== null && sha256(Buffer.from(await served.arrayBuffer())) === sha256(delivered) };
    await bed.release(booked.run).catch(() => undefined);
    return { pass, wrong, original, device, first, verification, job, back, volume, volumeJob, delivery, heldAfter, deviceOutput, manual, delivered, hubHolds };
  })();
  return mixedStory;
}
const failedCase = (m: Mixed, id: string) => (m.delivery.summary?.cases ?? []).find((one) => one.autoid === id) as { status: string; closing?: string; rounds?: number; root_cause?: string; root_cause_by?: string; device_output?: { end?: string }; conflict?: { author: string; manual: string }; anomaly_classification?: Array<{ label: string }>; model_claims?: { attribution?: string; evidence?: string }; dispatches?: unknown[] } | undefined;

test('S12-5 上机没跑通，原因是自动化用例写错了：设备输出留在 Hub 里，报告用一句话写明根本原因，delivery.json 里有设备输出原话和分析', T, async () => {
  const m = await mixed();
  const row = (m.job.rows ?? []).find((one) => one.item === m.wrong)!;
  assert.equal(row.verdict, 'fail', '设备报这一条没通过');
  assert.ok(m.deviceOutput.get(m.wrong)?.includes(DEVICE_LOG.wrong), 'Hub 里留着这一条的设备输出原话：' + m.deviceOutput.get(m.wrong));
  assert.equal(failedCase(m, m.wrong)?.status, 'failed', '交付里这一条是上机未通过');
  const one = failedCase(m, m.wrong)!;
  assert.deepEqual([caseCause(m.delivery.report ?? '', m.wrong), one.root_cause, one.root_cause_by], ['合成的间隔要重启组件后才生效。', '合成的间隔要重启组件后才生效。', 'model']);
  assert.ok(one.device_output?.end?.includes(DEVICE_LOG.wrong) && one.model_claims?.evidence?.includes(DEVICE_LOG.wrong), 'delivery.json 里有设备输出原话：' + JSON.stringify(one.model_claims));
  assert.deepEqual(one.anomaly_classification?.map((row) => row.label), [ATTRIBUTION_UI.producer_error], '原因归类的说法是词表里的');
});

test('S12-6 上机没跑通，原因是原始用例本身有问题：不硬改，报告写明用例和手册不一致，delivery.json 里有依据（原始用例原句、手册原话）', T, async () => {
  const m = await mixed();
  const one = failedCase(m, m.original);
  assert.equal(one?.closing, 'author_conflict', '标成原始用例与手册冲突：' + JSON.stringify(one?.closing));
  assert.equal(one?.dispatches?.length, 1, '不硬改，没有为它再上机：' + JSON.stringify(one?.dispatches));
  assert.equal(caseCause(m.delivery.report ?? '', m.original), '测试用例的要求和手册不一致。');
  assert.ok(one?.conflict?.author.includes(OUT_OF_RANGE) && one.conflict.manual.includes('arg2:int 1..60'), '依据是原始用例原句和手册原话：' + JSON.stringify(one?.conflict));
  assert.ok(m.manual.statement.includes('arg2:int 1..60'), 'Hub 锁定的手册里确有这句');
  assert.ok(one?.anomaly_classification?.some((row) => row.label === ATTRIBUTION_UI.author_input), '原因归类的说法是词表里的');
});

test('S12-7 上机没跑通，原因是设备的问题：报告写明，delivery.json 里有设备输出', T, async () => {
  const m = await mixed();
  const one = failedCase(m, m.device);
  assert.equal(one?.closing, undefined, '一次分析不结束一条用例，设备缺陷由多次执行确认：' + JSON.stringify(one?.closing));
  assert.equal(caseCause(m.delivery.report ?? '', m.device), '设备没有应答。', '报告写的是这次分析自己的那一句');
  assert.ok(one?.device_output?.end?.includes(DEVICE_LOG.device), 'delivery.json 里有设备输出');
  assert.ok(m.deviceOutput.get(m.device)?.includes(DEVICE_LOG.device), '这段设备输出就是 Hub 里留着的那一份');
  assert.ok(one?.anomaly_classification?.some((row) => row.label === ATTRIBUTION_UI.target_side), '原因归类的说法是词表里的');
});

test('S12-5 原因的六个说法：词表里原因的显示文字，就是所有者定的那六个（缺资料、测试用例的问题、编写模型的问题、临时故障、设备的问题、还没查清）', T, () => {
  assert.deepEqual(
    Object.values(ATTRIBUTION_UI).sort(),
    ['缺资料', '测试用例的问题', '编写模型的问题', '临时故障', '设备的问题', '还没查清'].sort(),
    '词表：' + JSON.stringify(ATTRIBUTION_UI),
  );
});

test('S12-18 只有一部分跑通：跑通的照常交付，没跑通的逐条写一句根本原因，报告、回复和 delivery.json 是同一句', T, async () => {
  const m = await mixed();
  assert.equal(m.delivery.code, 0, m.delivery.stderr + JSON.stringify(m.delivery.out.hints));
  assert.deepEqual(m.delivery.summary?.totals, { cases: 4, accepted: 1, failed: 3, unsettled: 0, unrun: 0 });
  assert.ok(m.delivery.files.includes('case.xlsx'), '跑通的这一条交付了自动化用例 Excel：' + m.delivery.files.join('、'));
  assert.equal(failedCase(m, m.pass)?.status, 'accepted');
  assert.deepEqual((m.volumeJob.rows ?? []).map((row) => [row.item, row.verdict]), [[m.pass, 'pass']], '交付的那一卷整卷上机，逐条通过');
  for (const id of [m.wrong, m.original, m.device]) {
    const cause = caseCause(m.delivery.report ?? '', id);
    assert.match(cause, /^[^。]+。$/, id);
    assert.ok(failedCase(m, id)?.root_cause === cause && String(m.delivery.out.reply).includes(`：${cause}`), id + '：' + cause);
  }
});

test('S12-20 他不认同某一条的结论：Hub 能拿出依据——原始用例原句、手册原话、设备输出', T, async () => {
  const m = await mixed();
  const found = await (await bed.connect(bed.member)).call('resolve_reference', { run: m.first.planRun, text: '合成健康检查生效（写错的用例）' });
  assert.notEqual(found.out.resolution, 'unresolved', '这句原始用例原句 Hub 找得到：' + JSON.stringify(found.out));
  assert.ok(found.out.references.some((one) => one.text === '合成健康检查生效（写错的用例）' && one.reference.includes('/kityminder@1/n/expected-w')), '原始用例原句，带出处（这一条自己的期望结果节点）：' + JSON.stringify(found.out.references));
  assert.ok(m.manual.statement.includes('arg2:int 1..60') && m.manual.reference.startsWith('tree:'), '手册原话，带出处：' + JSON.stringify(m.manual));
  assert.ok(m.deviceOutput.get(m.wrong)?.includes(DEVICE_LOG.wrong), '设备输出原话');
});

test('S12-20 他可以要求重编这一条：只开这一条的编译，别的结论不动', T, async () => {
  const m = await mixed();
  const before = JSON.stringify((await bed.jobs(m.verification.run)).map((one) => one.rows));
  const booked = await bed.book();
  try {
    const one = await bed.recompileOne(m.first, m.wrong);
    assert.deepEqual([...one.compile.items.keys()], [m.wrong], '只编这一条');
    assert.deepEqual(one.job.items, [m.wrong], '上机的也只有这一条');
  } finally {
    await bed.release(booked.run);
  }
  assert.equal(JSON.stringify((await bed.jobs(m.verification.run)).map((one) => one.rows)), before, '别的几条的结论没有变');
});

// Decision 232: a member works in one folder, and the folder keeps the files of the compile before. A compile is made from what its runs sealed when they were
// opened; before going on with it the compile workflow asks the Hub whether a run opened now would seal the same. Here the specification of the requirement is
// rewritten after the compile was opened: the question names it, the compile's files are set aside inside the folder, and the next start opens runs of its own
// there. The tools are the pack's own, run in the folder as the workflow runs them.
test('S12-20 续 规格书更新以后他要求重新编译：Hub 答得出这份编译用的规格书变了，同一个工作目录里上一次编译的文件收进 previous-compile-1，再开一次得到新的运行', { ...T, timeout: 290_000 }, async () => {
  const [id] = autoids(1);
  const cases = standardCases([id]).map((spec) => ({ ...spec, title: '合成需求 ' + SPEC_PAGE.requirement + ' 取文件' }));
  const spec = [{ file: SPEC_PAGE.file, requirement: SPEC_PAGE.requirement, spec_quote: SPEC_PAGE.header, subject_quote: '合成需求 ' + SPEC_PAGE.requirement }];
  const booked = await bed.book();
  try {
    const first = await bed.openByTool({ cases, booking: booked.run, spec });
    assert.equal(first.code, 0, '开始编译这一步没有成功。开始工具的原话：' + (first.stdout + first.stderr).slice(0, 600));
    const folder = first.folder;
    await writeFile(join(folder, 'scope.md'), '# 使用者原话，由主会话记录\n\n整份脑图。\n');
    const downloaded = await bed.inFolder(folder, 'download-run.ts', ['--hub', '%HUB_URL%', '--run', String(first.record?.plan_run), '--out', 'plan-run'], bed.member);
    assert.equal(downloaded.code, 0, (downloaded.stdout + downloaded.stderr).slice(0, 600));
    const where = ['--state', 'pipeline.json', '--open', 'open-compile.json'];
    const ask = async () => {
      const ran = await bed.inFolder(folder, 'pipeline.ts', ['inputs', ...where, '--hub', '%HUB_URL%'], bed.member);
      assert.equal(ran.code, 0, (ran.stdout + ran.stderr).slice(0, 600));
      return JSON.parse(ran.stdout) as { changed: Array<{ run: string; what: string }>; unknown: Array<{ run: string; what: string; reason?: string }> };
    };
    assert.deepEqual(await ask(), { schema: 'compile-inputs@1', changed: [], unknown: [] }, '什么都没有更新：再启动是接着做');

    bed.rewriteSpec(SPEC_PAGE.body + '\n不支持 scp 协议（修订）。\n');
    const after = await ask();
    assert.deepEqual(after.changed, [{ run: String(first.record?.recompose_run), what: 'source:evidence' }], '规格书改了，变的只有它：' + JSON.stringify(after));
    assert.deepEqual(after.unknown, []);

    const aside = JSON.parse((await bed.inFolder(folder, 'pipeline.ts', ['set-aside', ...where])).stdout) as { into: string | null; moved: string[] };
    assert.equal(aside.into, 'previous-compile-1', JSON.stringify(aside));
    assert.deepEqual((await readdir(folder)).sort(), ['previous-compile-1', 'previous-compiles.json', 'scope.md', 'spec.json'], '目录里只剩他写的范围、规格书的绑定、收起来的那一份和它的登记；收进去的是：' + aside.moved.join('、'));

    const second = await bed.openByTool({ cases, booking: booked.run, spec, folder });
    assert.equal(second.code, 0, '同一个目录里再开一次没有成功。开始工具的原话：' + (second.stdout + second.stderr).slice(0, 600));
    assert.notEqual(second.record?.plan_run, first.record?.plan_run, '是新的脚本编写运行');
    assert.notEqual(second.record?.recompose_run, first.record?.recompose_run, '是新的用例重组运行');
    assert.deepEqual((await ask()).changed, [], '新开的编译用的就是现在的规格书');
  } finally {
    bed.rewriteSpec();
    await bed.release(booked.run);
  }
});

// Until case-compile 3.53.0 a compile without a named specification had none. The tool reads the list of the manual store through the Hub into a file, goes by the number that the member said, and reads the file it finds.
test('S12-9 续 他只说了需求号，没有点名规格书：找规格书的工具经 Hub 读手册库的列表，按号找到那一份并读过，写进绑定文件，名称里有空格的也读得到、开得了运行；他说的号哪一份都没有时，列表留在文件里交给子代理按标题挑', { ...T, timeout: 290_000 }, async () => {
  const booked = await bed.book();
  try {
    // The user names this one as its file is called, with the blanks.
    const opened = await bed.openByTool({ cases: standardCases(autoids(1)), booking: booked.run, spec: [{ file: SPACED_PAGE.file }] });
    assert.equal(opened.code, 0, (opened.stdout + opened.stderr).slice(0, 600));
    assert.deepEqual(opened.record?.spec, [SPACED_PAGE.named]);
    const folder = opened.folder, subject = String(opened.record?.subject);
    const find = async (words: string, more: string[] = []) => {
      await writeFile(join(folder, 'scope.md'), '# 使用者原话，由主会话记录\n\n' + words + '\n');
      const ran = await bed.inFolder(folder, 'find-specifications.ts', ['--hub', '%HUB_URL%', '--subject', subject, ...more], bed.member);
      assert.equal(ran.code, 0, (ran.stdout + ran.stderr).slice(0, 600));
      return JSON.parse(ran.stdout) as { done: boolean; found: Array<{ name: string; by: string; numbers: string[] }>; missing: string[]; spec?: string; task?: string; unread?: string };
    };
    const byNumber = await find('把需求 ' + SPEC_PAGE.requirement + ' 的脑图编译成 Excel');
    assert.deepEqual([byNumber.done, byNumber.found.map((one) => [one.by, one.numbers]), byNumber.missing, byNumber.unread], [true, [['name', [SPEC_PAGE.requirement]]], [], undefined], JSON.stringify(byNumber));
    assert.deepEqual(JSON.parse(await readFile(join(folder, byNumber.spec!), 'utf8')), [{ file: SPEC_PAGE.file }]);
    const spaced = await find('把需求 ' + SPACED_PAGE.requirement + ' 的脑图编译成 Excel');
    assert.deepEqual([spaced.done, spaced.found.map((one) => one.numbers), JSON.parse(await readFile(join(folder, spaced.spec!), 'utf8'))], [true, [[SPACED_PAGE.requirement]], [{ file: SPACED_PAGE.named }]], JSON.stringify(spaced));
    const open = await find('把需求 90554 的脑图编译成 Excel');
    assert.deepEqual([open.done, open.found, open.missing, open.task?.includes('specification-search/list.txt')], [false, [], ['90554'], true], JSON.stringify(open));
    assert.equal(await readFile(join(folder, 'specification-search', 'list.txt'), 'utf8'), [SPEC_PAGE.path, SPACED_PAGE.path].map((path) => path.slice(1) + '\n').sort().join(''));
    const settled = await find('把需求 90554 的脑图编译成 Excel', ['--picked', Buffer.from(JSON.stringify([SPEC_PAGE.path.slice(1)])).toString('base64')]);
    assert.deepEqual([settled.done, settled.found, settled.missing], [true, [], ['90554']], '标题挑中的那一份里没有这个号，不绑定');
  } finally {
    await bed.release(booked.run);
  }
});

// Decision 232, the devices: a member says only "compile this again", and the build is the one his devices run now. What the Hub kept from the booking can be days
// old (on 2026-12-09 it was five days old and named another version line), so the start tool has the Hub read the devices at that moment; and a compile opened for
// the build the devices ran then is one whose inputs changed once they run another.
test('S12-20 续 设备上的构建换过了，他只说重新编译：开编时 Hub 当场重读设备，按现在的构建开；照旧构建开的那份编译，Hub 答得出设备上的构建变了', { ...T, timeout: 290_000 }, async () => {
  const cases = standardCases(autoids(1));
  const booked = await bed.book();
  try {
    // The devices were moved to another build after the booking: a start that names no build takes the one they run now, which the knowledge of this bed has no root for.
    bed.gateway.behaviour.version = 'Rel_FAMX_10_6_1_58';
    const moved = await bed.openByTool({ cases, booking: booked.run, noBuild: true });
    assert.notEqual(moved.code, 0, '预订时看到的是 57，设备现在是 58：不能照 57 开');
    assert.match(moved.stdout + moved.stderr, /Rel_FAMX_10_6_1_58/, '开始工具用的是设备现在的构建：' + (moved.stdout + moved.stderr).slice(0, 600));
    assert.equal(moved.record, null);

    bed.gateway.behaviour.version = 'Rel_FAMX_10_6_1_57';
    const first = await bed.openByTool({ cases, booking: booked.run, noBuild: true });
    assert.equal(first.code, 0, '开始编译这一步没有成功。开始工具的原话：' + (first.stdout + first.stderr).slice(0, 600));
    assert.equal(first.record?.build, 'Rel_FAMX_10_6_1_57', '没有写构建，按设备上读到的定');
    const ask = async () => {
      const ran = await bed.inFolder(first.folder, 'pipeline.ts', ['inputs', '--state', 'pipeline.json', '--open', 'open-compile.json', '--hub', '%HUB_URL%'], bed.member);
      assert.equal(ran.code, 0, (ran.stdout + ran.stderr).slice(0, 600));
      return JSON.parse(ran.stdout) as { changed: Array<{ run: string; what: string }>; unknown: Array<{ run: string; what: string; reason?: string }> };
    };
    assert.deepEqual(await ask(), { schema: 'compile-inputs@1', changed: [], unknown: [] }, '设备没动：再启动是接着做');

    bed.gateway.behaviour.version = 'Rel_FAMX_10_6_1_58';
    const after = await ask();
    assert.deepEqual(after.changed, [{ run: String(first.record?.plan_run), what: 'devices' }], '设备换了构建，变的只有它：' + JSON.stringify(after));
  } finally {
    bed.gateway.behaviour.version = 'Rel_FAMX_10_6_1_57';
    await bed.release(booked.run);
  }
});

// The 2026-12-21 opening refusal reached a booking with ten stored probe
// observations. Two were the product's DUT builds, eight helper probes contained
// no build values, and the passive device remained unprobed. Exercise the Hub's
// real acquisition and observations, without manufacturing a tool reply.
test('S12-20 续 辅助设备的版本探针有原件却无构建，受测两台读数完整才开编', { ...T, timeout: 600_000 }, async () => {
  const mixed = await openMixedVersionCompileBed();
  try {
    const booked = await mixed.book();
    assert.equal(booked.answer.isError, false, booked.answer.text);
    const record = await mixed.runRecord(booked.run);
    const manifest = (record.groups as Array<{ manifest: { beds: Array<{ devices: Array<{ name: string; type: string }> }> } }>)[0]!.manifest;
    const devices = manifest.beds[0]!.devices;
    const dut = devices.filter(device => device.type === 'load-balancer');
    assert.equal(devices.length, 11);
    assert.equal(dut.length, 2);
    const claims = record.device_observations as Claim[];
    const observed = claims.filter(claim => typeof claim.statement.data?.label === 'string');
    const target = observed.filter(claim => dut.some(device => String(claim.statement.data!.label).endsWith('/' + device.name)));
    const helper = observed.filter(claim => !target.includes(claim));
    assert.deepEqual([observed.length, target.length, helper.length], [10, 2, 8]);
    assert.ok(observed.every(claim => claim.grounds.some(ground => /^src:[0-9a-f]{64}$/.test(ground))));
    assert.ok(target.every(claim => claim.statement.data?.build === mixed.site.RELEASED && Array.isArray(claim.statement.data.values) && claim.statement.data.values.length > 0));
    assert.ok(helper.every(claim => claim.statement.data?.build === null && Array.isArray(claim.statement.data.values) && claim.statement.data.values.length === 0));
    assert.equal(claims.filter(claim => claim.statement.data?.kind === 'no_command_devices').length, 1);

    const ids = autoids(2), cases = standardCases(ids);
    for (const noBuild of [true, false]) {
      const opened = await mixed.openByTool({ cases, booking: booked.run, noBuild });
      assert.equal(opened.code, 0, (opened.stdout + opened.stderr).slice(0, 1000));
      assert.equal(opened.record?.build, mixed.site.RELEASED);
    }

    const openedRuns = async () => (await Promise.all(['case-compile', 'recompose'].map(pack =>
      mixed.world.hub.records.store.find({ kind: 'run', key: 'runs.pack', value: pack })
    ))).map(page => page.items.length);
    const before = await openedRuns(), secondTarget = devices.indexOf(dut[1]!);
    // The booking's old observations still contain two valid builds. Losing one
    // current DUT value must not silently take the old value or ignore that DUT.
    mixed.gateway.behaviour.versionBySeat![secondTarget] = null;
    for (const noBuild of [true, false]) {
      const missing = await mixed.openByTool({ cases, booking: booked.run, noBuild });
      assert.notEqual(missing.code, 0);
      assert.equal(missing.record, null);
    }
    // A current disagreement between the DUTs is also a refusal, both for a
    // named build and when the tool is to select the build from its observations.
    mixed.gateway.behaviour.versionBySeat![secondTarget] = mixed.site.UNRELEASED;
    for (const noBuild of [true, false]) {
      const mismatch = await mixed.openByTool({ cases, booking: booked.run, noBuild });
      assert.notEqual(mismatch.code, 0);
      assert.equal(mismatch.record, null);
    }
    assert.equal(mixed.gateway.calls.send, 0);
    assert.deepEqual(await openedRuns(), before, 'no recompose or plan run was opened for a missing or mismatched DUT');

    // Restore just the DUT; the eight helper readings are still empty. An actual
    // workflow, independent Hub workbook proof and synthetic execution must work.
    mixed.gateway.behaviour.versionBySeat![secondTarget] = mixed.site.RELEASED;
    const flow = await runCompileFlow(mixed, { cases, booking: booked.run });
    assert.equal(flow.result.status, 'done', JSON.stringify(flow.result));
    assert.deepEqual(flow.result.totals, { cases: 2, accepted: 2, failed: 0, unsettled: 0, unrun: 0 });
    assert.deepEqual(flow.sent.map(one => one.ids), [ids]);
    const delivered = String(flow.result.delivery);
    const directory = isAbsolute(delivered) ? delivered : join(flow.folder, delivered);
    const workbook = await readFile(join(directory, 'case.xlsx'));
    const receipt = JSON.parse(await readFile(join(directory, 'delivery.json'), 'utf8'));
    assert.deepEqual(workbook, flow.sent[0]!.payload);
    assert.equal(receipt.pass_volume.sha256, sha256(workbook));
    assert.deepEqual(await mixed.held(), []);
  } finally {
    await mixed.close();
  }
});

test('S12-20 续 同一份预订下交计划后第二台设备换了构建：不派发，也不清理第一台设备', T, async () => {
  const { booking, otherBuild: s } = await ownLeftovers();
  assert.equal(s.job.outcome, 'not_dispatched');
  assert.deepEqual([s.sends, s.cleans], [0, 0]);
  assert.deepEqual(s.residue, LEFT_BY_HIM);
  assert.ok(s.held.some((row) => row.run === booking));
});

test('S12-21 交付的文件写在 Circle 的项目文件夹里，交付的工作簿就是 Hub 里验证过并留有记录的那一份', T, async () => {
  const m = await mixed();
  assert.ok(m.delivery.files.includes('case.xlsx') && m.delivery.files.includes('delivery_report.md') && m.delivery.files.includes('delivery.json'), '交付目录里的文件：' + m.delivery.files.join('、'));
  assert.ok(m.delivered !== null, '读得到交付的工作簿');
  assert.equal(sha256(m.delivered!), m.volumeJob.sha256, '交付的工作簿，字节就是 Hub 派发验证的那一份');
  assert.equal(m.hubHolds.status, 200, 'Hub 里留着这份工作簿的原字节');
  assert.equal(m.hubHolds.same, true, '而且与交付目录里的一致');
});

test('S12-22 编译结束以后（有的没通过）：测试环境自动释放，交付里说明已经释放', T, async () => {
  const m = await mixed();
  assert.deepEqual(m.heldAfter, [], '交付完成后没有人占着测试环境：' + JSON.stringify(m.heldAfter));
  assert.equal((m.delivery.out.booking as { state?: string } | undefined)?.state, 'released');
  assert.match(String(m.delivery.out.reply), /测试环境的预订已释放/);
});

test('S12-16 他合上电脑、关了 Circle：已经发到设备上的继续跑，回来以后接着来，不重做', T, async () => {
  const m = await mixed();
  assert.equal(m.job.ended, 'done', '离开期间设备上跑完的结果被 Hub 收下');
  assert.equal(m.job.rows?.length, 4, '四条的结果都在');
  const note = m.back.answer.dispatch?.[0];
  assert.ok(note?.result, '回来以后重交，答复里就有设备输出的引用，不用重做：' + JSON.stringify(m.back.answer.dispatch));
  assert.equal(m.back.sends, 1, '这期间 Hub 只向设备发过这一次');
});

// ================================================================ S12-5 the cap of rounds, S12-19 nothing passes

/**
 * Two cases that fail in each of three rounds: the plan of one is changed in every round, the plan of the other goes to the device as it was. They are delivered twice, with another analysis of the second case each time.
 * Three stories below ask about them; until 2026-12-26 each of them ran three rounds of its own.
 */
interface Thrice { changed: string; same: string; rounds: Array<Array<{ item: string; verdict: string }>>; sends: string[][]; delivery: Delivery; disputed: Delivery; claimed: { author: string; manual: string; reference: string } }
const REFUSAL = 'ERROR: this build does not take an interval above 30';
let thriceStory: Promise<Thrice> | null = null;
function failedThrice(): Promise<Thrice> {
  thriceStory ??= (async () => {
    const [changed, same] = autoids(2);
    const cases = standardCases([changed, same]);
    for (const [id, text] of [[changed, DEVICE_LOG.wrong], [same, REFUSAL]] as const) { bed.gateway.behaviour.verdict.set(id, 'bad'); bed.gateway.behaviour.log.set(id, text); }
    const booked = await bed.book();
    try {
      const compiles: Compile[] = [], runs: string[] = [], rounds: Thrice['rounds'] = [], sendsBefore = bed.gateway.submissions.length;
      for (const step of [GOOD_STEP, 'widget health interval pool-a 59', 'widget health interval pool-a 58']) {
        // a rework goes on with the recomposition of the first round: a plan that is not changed is then the same plan
        const compile = await bed.startCompile({ cases, booking: booked.run, ...(compiles.length ? { reuse: compiles[0], predecessor: compiles.at(-1)!.planRun } : {}) });
        await bed.handIn(compile, { [changed]: { step }, [same]: { step: GOOD_STEP } });
        const verification = await bed.verify(compile);
        rounds.push(((await bed.settle(verification)).rows ?? []).map(({ item, verdict }) => ({ item, verdict: String(verdict) })));
        compiles.push(compile);
        runs.push(verification.run);
      }
      const sends = bed.gateway.submissions.slice(sendsBefore).map((one) => one.ids);
      const knowledge = await requestHttp(bed.world.hub.port, '/run-export/' + compiles[0].planRun + '/knowledge', { headers: { authorization: 'Bearer ' + bed.member.token } });
      const node = knowledge.body.split('\n').filter(Boolean).map((line) => JSON.parse(line) as { path?: string; entries?: Array<{ reference: string; statement: string }> }).find((one) => one.path === '/commands/widget/health/interval');
      const claimed = { author: GOOD_STEP + ' > ' + GOOD_EXPECTED, manual: node!.entries![0].statement + '（模型自己加的一句说明）', reference: node!.entries![0].reference };
      const ofChanged = { round: 3, judged: '模型的判断：三种写法设备都没有让间隔生效', cause: '间隔没有生效', remedy: '由使用者决定怎么办', evidence: DEVICE_LOG.wrong, attribution: 'producer_error' };
      const delivery = await bed.deliver(compiles[0], runs, { [changed]: ofChanged, [same]: { round: 3, judged: '模型的判断：设备拒绝了原始用例要求的间隔', cause: '设备拒绝了这条命令', remedy: '如实报告；是否报设备的问题由使用者定', evidence: REFUSAL, attribution: 'target_side', defect_candidate: { repro: GOOD_STEP, expected: GOOD_EXPECTED, actual: REFUSAL } } }, { keepBooking: true });
      const disputed = await bed.deliver(compiles[0], runs, { [changed]: ofChanged, [same]: { round: 3, judged: '模型的判断：原始用例要的取值手册里没有', cause: '设备拒绝了这条命令', remedy: '由作者或使用者裁定原始用例', evidence: REFUSAL, attribution: 'author_input', author_conflict: claimed } });
      return { changed, same, rounds, sends, delivery, disputed, claimed };
    } finally {
      await bed.release(booked.run).catch(() => undefined);
    }
  })();
  return thriceStory;
}
const verdictsOf = (s: Thrice, id: string): Array<string | undefined> => s.rounds.map((rows) => rows.find((row) => row.item === id)?.verdict);

test('S12-5 有轮数上限：同一条改了三份不同内容仍没跑通，交付里标成没编成，写明原因和下一步，不再要第四轮', T, async () => {
  const s = await failedThrice();
  assert.deepEqual(verdictsOf(s, s.changed), ['fail', 'fail', 'fail']);
  const one = (s.delivery.summary?.cases ?? []).find((row) => row.autoid === s.changed) as { status: string; closing?: string; rounds?: number } | undefined;
  assert.equal(one?.rounds, 3, '做了三轮：' + JSON.stringify(one));
  assert.equal(one?.closing, 'authoring_failure', '到了上限，这一条标成没编成：' + JSON.stringify(one));
  assert.equal(caseCause(s.delivery.report ?? '', s.changed), '间隔没有生效。', '没有根本原因那一项的分析，用它的原因里的第一句');
});

/** Two cases that both fail the same way on the device: delivered, and the booking this compile took is released by the delivery. */
let noneStory: Promise<{ cases: ReturnType<typeof standardCases>; delivery: Delivery; heldAfter: unknown[]; shared: string }> | null = null;
function noneePassed() {
  noneStory ??= (async () => {
    const cases = standardCases(autoids(2));
    const shared = 'ERROR: the build on the device is not the build these cases need';
    for (const one of cases) { bed.gateway.behaviour.verdict.set(one.autoid!, 'bad'); bed.gateway.behaviour.log.set(one.autoid!, shared); }
    const booked = await bed.book();
    try {
      const compile = await bed.startCompile({ cases, booking: booked.run });
      await bed.handIn(compile);
      const verification = await bed.verify(compile);
      await bed.settle(verification);
      const notes: Record<string, unknown> = {};
      for (const one of cases) notes[one.autoid!] = { round: 1, judged: '模型的判断：设备上的构建不对', cause: '构建不对', remedy: '由使用者联系管理员换构建', evidence: shared, attribution: 'target_side' };
      const delivery = await bed.deliver(compile, [verification.run], notes);
      return { cases, delivery, heldAfter: await bed.held(), shared };
    } finally {
      await bed.release(booked.run).catch(() => undefined);
    }
  })();
  return noneStory;
}

test('S12-19 一条都没跑通：逐条写原因，共同的原因是同一句话，最后说明测试环境有没有释放', T, async () => {
  const { cases, delivery, heldAfter } = await noneePassed();
  assert.equal(delivery.code, 0, delivery.stderr + JSON.stringify(delivery.out.hints));
  assert.deepEqual(delivery.summary?.totals, { cases: 2, accepted: 0, failed: 2, unsettled: 0, unrun: 0 });
  assert.ok(!delivery.files.includes('case.xlsx'), '没有可交付的自动化用例 Excel');
  for (const one of cases) assert.equal(caseCause(delivery.report ?? '', one.autoid!), '构建不对。', one.autoid);
  assert.match(String(delivery.out.reply), /测试环境的预订已释放/, '最后说明环境已经释放');
  assert.deepEqual(heldAfter, [], '环境确实释放了');
});

// ================================================================ S12-8: the device refuses what the original case demands

// Decision 218 (the owner, 2026-12-03) replaces what this case said before ("stop before the second round and ask the user"): nobody is asked.
// The compile sends the case to the device again, which is the confirmation, and after the third round it reports what the device said. The flow's
// own part (a plan may repeat a refused command when the kept analysis names the device, and a plan that changes the original case goes back to its
// writer) is tested with the pack. This test holds what every client meets at the Hub: the same content is dispatched in each round, and the delivery
// reports the device's words with the cause.
test('S12-8 设备拒绝了原始用例要求的命令：不问使用者，同样的内容再上机确认，三轮都被拒后如实报告，原因写设备的问题', T, async () => {
  const s = await failedThrice();
  assert.deepEqual(verdictsOf(s, s.same), ['fail', 'fail', 'fail'], '每一轮同样的内容照样发到设备，设备照样拒绝');
  assert.deepEqual(s.sends.map((ids) => ids.includes(s.same)), [true, true, true], '三轮都发到了设备，没有哪一轮停下来等人');
  const one = (s.delivery.summary?.cases ?? []).find((row) => row.autoid === s.same) as { status: string; closing?: string; dispatches?: unknown[] } | undefined;
  assert.equal(one?.dispatches?.length, 3, '交付里列出三次上机：' + JSON.stringify(one?.dispatches?.length));
  assert.equal(one?.closing, undefined, '设备缺陷由流水线的状态写明，这里没有：' + JSON.stringify(one?.closing));
  assert.equal(caseCause(s.delivery.report ?? '', s.same), '设备拒绝了这条命令。', '报告写的是这次分析自己的那一句');
  assert.ok(JSON.stringify(one).includes(JSON.stringify(REFUSAL).slice(1, -1)), 'delivery.json 里有设备原话');
});

// The real compile of 2026-12-03 on the second instance: three rounds failed, the analysis of the third named the original case and added a
// conflict with the manual whose two quotations were not word for word (nodes of the mind map joined by " > ", a manual row with the model's own
// remark after it). The delivery then stopped as incomplete and kept the environment booked until somebody corrected the quotations. Under
// decision 218 nobody is asked: the delivery is finished, the case is not closed by the claim, and the report shows the claim as the model's.
test('S12-8 续 三轮都没过，失败分析提出原始用例与手册冲突而引文不是逐字的：照样交付，报告里列出模型提出的两段话，不停下来等人改引文', T, async () => {
  const s = await failedThrice();
  assert.equal(s.disputed.code, 0, '交付做完了，没有因为引文停下：' + s.disputed.stderr + JSON.stringify(s.disputed.out.hints));
  assert.deepEqual(s.disputed.out.hints, [], '没有留给人去补的缺项');
  const one = (s.disputed.summary?.cases ?? []).find((row) => row.autoid === s.same) as { status: string; closing?: string; dispatches?: unknown[] } | undefined;
  assert.equal(one?.dispatches?.length, 3, '交付里列出三次上机');
  assert.notEqual(one?.closing, 'author_conflict', '没有核对上的冲突不算定论：' + JSON.stringify(one?.closing));
  assert.equal(caseCause(s.disputed.report ?? '', s.same), '设备拒绝了这条命令。');
  assert.deepEqual((one as { model_claims?: { author_conflict?: unknown } } | undefined)?.model_claims?.author_conflict, s.claimed, 'delivery.json 里照样有模型提出的两段话');
});

// ================================================================ S12-9: a device dies while the workbook runs

interface Died {
  ids: string[];
  compile: Compile;
  verification: Verification;
  job: Job;
  since: string;
  next: { compile: Compile; verification: Verification; sends: string[][] };
}
const DOWN_SINCE = '2026-11-27T03:47:09.000Z';
let died: Promise<Died> | null = null;
function diedStory(): Promise<Died> {
  died ??= (async () => {
    const ids = autoids(3);
    const cases = standardCases(ids);
    const booked = await bed.book();
    try {
      bed.gateway.behaviour.diedAt = 1;
      bed.gateway.behaviour.deviceDown = { device: 'dut1', since: DOWN_SINCE };
      const compile = await bed.startCompile({ cases, booking: booked.run });
      await bed.handIn(compile);
      const verification = await bed.verify(compile);
      const job = await bed.settle(verification);
      // he mends the device: the gateway is whole again, and Circle goes on
      bed.gateway.reset();
      const before = bed.gateway.submissions.length;
      const next = await bed.continueAfterRepair(compile);
      await bed.settle(next.verification).catch(() => undefined);
      return { ids, compile, verification, job, since: DOWN_SINCE, next: { ...next, sends: bed.gateway.submissions.slice(before).map((one) => one.ids) } };
    } finally {
      await bed.release(booked.run);
    }
  })();
  return died;
}

test('S12-9 中途设备死机：已经跑完的那一条，结果保留（通过）', { ...T, timeout: 290_000 }, async () => {
  const s = await diedStory();
  const row = (s.job.rows ?? []).find((one) => one.item === s.ids[0])!;
  assert.ok(row?.evidence?.log !== undefined, '这一条的设备输出留着');
  assert.equal(row.verdict, 'pass', '跑完的这一条的结果保留，不因为后面的设备死机而丢：' + JSON.stringify(row));
});

test('S12-9 中途设备死机：没跑的两条不丢，各有一条记录，写明没有跑到', T, async () => {
  const s = await diedStory();
  assert.deepEqual((s.job.rows ?? []).map((one) => one.item), s.ids, '三条都有记录');
  for (const id of s.ids.slice(1)) {
    const row = (s.job.rows ?? []).find((one) => one.item === id)!;
    assert.notEqual(row.verdict, 'pass');
    assert.ok(typeof row.missing_fact === 'string' && row.missing_fact.length > 0 && typeof row.next_action === 'string', id + ' 写明缺什么、下一步：' + JSON.stringify(row));
  }
});

// The time is said in the Hub's own clock, which is the clock of this process: the minute the gateway reports, read in the zone the test runs in.
test('S12-9 中途设备死机：回答写明是哪一台设备、从什么时候开始连不上', T, async () => {
  const s = await diedStory();
  const words = jobWords(s.job);
  assert.ok(words.includes('dut1'), '写明是哪一台：' + words.slice(0, 800));
  const at = new Date(s.since);
  const minute = String(at.getHours()).padStart(2, '0') + ':' + String(at.getMinutes()).padStart(2, '0');
  assert.ok(words.includes(minute), '写明从什么时候开始（' + minute + '）：' + words.slice(0, 800));
});

test('S12-9 中途设备死机：他修好以后从断的地方接着派发，只发没有结果的两条，不重跑已经有结果的', { ...T, timeout: 290_000 }, async () => {
  const s = await diedStory();
  const last = s.next.sends.at(-1);
  assert.ok(last !== undefined, '修好以后又派发了：' + JSON.stringify(s.next.sends));
  assert.deepEqual(last, s.ids.slice(1), '只发没有结果的两条：' + JSON.stringify(s.next.sends));
});

// ================================================================ S12-10: the receipt of a submission never came

interface Lost { compile: Compile; verification: Verification; job: Job; workbookDigest: string; sendsOfIt: () => number }
let lostStory: Promise<Lost> | null = null;
function lost(): Promise<Lost> {
  lostStory ??= (async () => {
    const cases = standardCases(autoids(1));
    const booked = await bed.book();
    try {
      const compile = await bed.startCompile({ cases, booking: booked.run, autoid: cases[0].autoid });
      await bed.handIn(compile);
      bed.gateway.behaviour.loseReceipt = true;
      const verification = await bed.verify(compile);
      const job = await bed.settle(verification);
      bed.gateway.behaviour.loseReceipt = false;
      // Circle reads the progress again and again, and the administrator is not asked
      for (let k = 0; k < 3; k++) await bed.progress(verification);
      const workbookDigest = sha256(verification.workbook);
      return { compile, verification, job, workbookDigest, sendsOfIt: () => bed.gateway.submissions.filter((one) => one.digest === workbookDigest).length };
    } finally {
      await bed.release(booked.run).catch(() => undefined);
    }
  })();
  return lostStory;
}

test('S12-10 发到设备上以后没收到回执：系统自己向执行器查清这一次请求的下落并接着做，不需要管理员介入', T, async () => {
  const s = await lost();
  assert.equal(s.job.frozen, false, '没有因为不知道跑没跑而冻结，等管理员：' + JSON.stringify([s.job.outcome, s.job.next_action]));
  assert.equal(s.job.outcome, 'effective', '查清以后接着做完了：' + JSON.stringify([s.job.outcome, s.job.next_action]));
});

test('S12-10 发到设备上以后没收到回执：不管怎么读进展、读多少遍，都绝不重复发送', T, async () => {
  const s = await lost();
  assert.equal(s.sendsOfIt(), 1, '同一份工作簿只向设备发过一次');
});

// ================================================================ S12-12: what the last run left on the device

/** One compile, verified, and the leftover on seat 0 after it: what the next compile finds on the bed. */
async function leftover(who: 'member' | 'other', lines: string[]) {
  const person = who === 'member' ? bed.member : bed.other;
  const [x] = autoids(1);
  const booked = await bed.book(person);
  assert.equal(booked.answer.isError, false, booked.answer.text);
  const compile = await bed.startCompile({ member: person, cases: standardCases([x]), booking: booked.run, autoid: x });
  await bed.handIn(compile);
  const job = await bed.settle(await bed.verify(compile), person);
  assert.equal(job.outcome, 'effective', '前一次编译正常跑完：' + JSON.stringify(job.next_action));
  bed.gateway.behaviour.residue.set(0, lines);
  return { person, booked };
}

/**
 * He has compiled on this bed before and left something on seat 0. His next compile hands its workbook in three times: while the second device runs another build, while what he left cannot be cleaned, and when it can.
 * Until 2026-12-26 each of the three was a story with two compiles of its own.
 */
interface Sent { job: Job; /** What went to the devices for it: workbooks, and cleanings. */ sends: number; cleans: number; ofIt: number; residue: string[] | undefined; seatsWithResidue: number; held: Array<{ run: string }> }
interface OwnLeftovers { booking: string; otherBuild: Sent; notCleanable: Sent; cleaned: Sent }
const LEFT_BY_HIM = ['peer-x 192.0.2.99'];
let ownStory: Promise<OwnLeftovers> | null = null;
function ownLeftovers(): Promise<OwnLeftovers> {
  ownStory ??= (async () => {
    const { booked } = await leftover('member', LEFT_BY_HIM), behaviour = bed.gateway.behaviour;
    try {
      const [id] = autoids(1);
      const compile = await bed.startCompile({ cases: standardCases([id]), booking: booked.run, autoid: id });
      await bed.handIn(compile);
      const send = async (): Promise<Sent> => {
        const { send: sends, clean: cleans } = bed.gateway.calls, verification = await bed.verify(compile), job = await bed.settle(verification);
        return { job, sends: bed.gateway.calls.send - sends, cleans: bed.gateway.calls.clean - cleans, ofIt: bed.gateway.submissions.filter((one) => one.digest === sha256(verification.workbook)).length, residue: behaviour.residue.get(0)?.slice(), seatsWithResidue: behaviour.residue.size, held: await bed.held() };
      };
      behaviour.versionBySeat = { 1: 'Rel_FAMX_10_6_1_58' };
      const otherBuild = await send();
      behaviour.versionBySeat = undefined;
      behaviour.cleanable = false;
      const notCleanable = await send();
      behaviour.cleanable = true;
      return { booking: booked.run, otherBuild, notCleanable, cleaned: await send() };
    } finally {
      bed.gateway.reset();
      await bed.release(booked.run);
    }
  })();
  return ownStory;
}

test('S12-12 设备上有他自己上一次编译留下的东西：开始前自动清理，然后接着上机，不用找管理员', T, async () => {
  const { cleaned: s } = await ownLeftovers();
  assert.equal(s.job.outcome, 'effective', '清理以后上机了：' + JSON.stringify([s.job.outcome, jobWords(s.job).slice(0, 400)]));
  assert.equal(s.ofIt, 1, '发到设备上一次');
  assert.equal(s.seatsWithResidue, 0, '设备上他自己留下的东西已经清掉');
});

test('S12-12 设备上有别人留下的东西：不动它，写明留下的是什么（哪一台、哪条核对），这次不上机', T, async () => {
  const left = await leftover('other', ['peer-x 192.0.2.99']);
  await bed.release(left.booked.run, left.person);
  const booked = await bed.book();
  try {
    const [y] = autoids(1);
    const compile = await bed.startCompile({ cases: standardCases([y]), booking: booked.run, autoid: y });
    await bed.handIn(compile);
    const cleans = bed.gateway.calls.clean;
    const verification = await bed.verify(compile);
    const job = await bed.settle(verification);
    assert.equal(job.outcome, 'not_dispatched', '没有上机：' + job.outcome);
    assert.equal(bed.gateway.submissions.filter((one) => one.digest === sha256(verification.workbook)).length, 0, '什么也没有发到设备上');
    assert.equal(bed.gateway.calls.clean, cleans, '没有动设备上别人留下的东西');
    assert.deepEqual(bed.gateway.behaviour.residue.get(0), ['peer-x 192.0.2.99'], '留着的原样还在');
    assert.ok(jobWords(job).includes('dut0'), '写明留下东西的是哪一台：' + jobWords(job).slice(0, 600));
  } finally {
    await bed.release(booked.run);
  }
});

test('S12-12 设备上自己留下的东西清不掉：写明留下的是什么，这次不上机，也不动别的', T, async () => {
  const { notCleanable: s } = await ownLeftovers();
  assert.equal(s.job.outcome, 'not_dispatched', '没有上机：' + s.job.outcome);
  assert.deepEqual([s.sends, s.ofIt], [0, 0], '什么也没有发到设备上');
  assert.ok(jobWords(s.job).includes('dut0'), '写明留下东西的是哪一台：' + jobWords(s.job).slice(0, 600));
});

test('S12-12 续 测试环境声明了上机前清理：发到设备上的自动化用例 Excel 里，第一条用例以声明的清理调用开头，整份只出现一次，之后才是这条用例自己的步骤', T, async () => {
  const [x, y] = autoids(2);
  const booked = await bed.book();
  try {
    const compile = await bed.startCompile({ cases: standardCases([x, y]), booking: booked.run });
    await bed.handIn(compile);
    const verification = await bed.verify(compile);
    const job = await bed.settle(verification);
    assert.equal(job.outcome, 'effective', 'Hub 核对正确并上机了：' + JSON.stringify([job.outcome, jobWords(job).slice(0, 400)]));
    const sent = bed.gateway.submissions.filter((one) => one.digest === sha256(verification.workbook));
    assert.equal(sent.length, 1, '发到设备上的就是 Hub 核对过的那一份，发了一次');
    // The executed rows of the workbook the device received: the case number (A), the statement number (C), the call (E, F) and its argument (G).
    const rows = coreModel(sent[0].payload).sheets[0].rows
      .map((row) => Object.fromEntries(row.cells.map((cell) => [cell.reference.replace(/[0-9]+$/, ''), cell.text])) as Record<string, string | undefined>)
      .filter((cells) => (cells.E ?? '') !== '' && /^[0-9]+$/.test(cells.C ?? ''));
    const first = rows.findIndex((cells) => (cells.A ?? '') !== '');
    assert.deepEqual(rows.slice(first, first + PREPARATION.length).map((cells) => [cells.E, cells.F, cells.G]), PREPARATION.map((call) => [call.object, call.method, call.args[0]]), '第一条用例以声明的清理调用开头');
    assert.equal(rows.filter((cells) => PREPARATION.some((call) => call.args[0] === cells.G)).length, PREPARATION.length, '清理调用整份只出现一次，第二条用例前面没有');
    const own = rows[first + PREPARATION.length];
    assert.deepEqual([own.A ?? '', own.C], ['', '2'], '清理之后是这条用例自己的第一步，步骤号和没有清理时一样');
    assert.deepEqual(rows.map((cells) => cells.A ?? '').filter((id) => id !== '').sort(), [x, y].sort(), '两条用例都在这一份里');
  } finally {
    await bed.release(booked.run);
  }
});

// ================================================================ S12-17: he wants to stop in the middle

test('S12-17 他中途停下，把测试环境还回去：停了以后不会再有新的派发，Hub 说明这次没有发到设备', T, async () => {
  const [x] = autoids(1);
  const booked = await bed.book();
  const compile = await bed.startCompile({ cases: standardCases([x]), booking: booked.run, autoid: x });
  await bed.handIn(compile);
  // the plans are accepted; he says stop, and Circle gives the environment back before the workbook goes anywhere
  const released = await bed.release(booked.run);
  assert.equal(released.isError, false, released.text);
  assert.deepEqual(await bed.held(), [], '环境释放了');
  const before = bed.gateway.calls.send;
  const verification = await bed.verify(compile);
  assert.ok((verification.submitted.dispatch ?? []).every((note) => (note as { outcome?: string }).outcome === 'not_dispatched'), '这次没有发到设备：' + JSON.stringify(verification.submitted.dispatch));
  assert.equal(bed.gateway.calls.send, before, '没有再向设备发任何东西');
  assert.ok((verification.submitted.dispatch ?? []).every((note) => note.text.length > 0), '答复写明这次为什么没有发：' + JSON.stringify(verification.submitted.dispatch));
});

// ---- What he is told when he says stop, and what the Hub then holds. The stop is the stop command of the compile workflow: it reads the
// jobs of the compile's runs from the Hub with the member's own token and gives the compile's own booking back when nothing of the compile
// is still on the devices. It is said in three situations: nothing has gone to the devices yet, a job is on the devices and the device is
// still working on it, and the job on the devices has ended. The workflow is in the step "merging" (the workbook is about to go out) or
// "waiting" (a job is on the devices) when he says it.
const noStop = (stopped: Stopped): string => '这个提交里的编译工具没有给出「停下」的答复：退出码 ' + stopped.code + '，' + (stopped.stdout + stopped.stderr).slice(0, 400);

/** He says stop when the plans are accepted and the workbook has not gone out: nothing is on the devices. */
interface QuietStop {
  compile: Compile;
  stopped: Stopped;
  heldAfter: Array<{ key: string }>;
  /** What the Hub answered when the workbook was handed in after the stop. */
  later: SubmitAnswer;
  sends: { before: number; after: number };
}
let quietStory: Promise<QuietStop> | null = null;
function quietStop(): Promise<QuietStop> {
  quietStory ??= (async () => {
    const [x] = autoids(1);
    const booked = await bed.book();
    try {
      const compile = await bed.startCompile({ cases: standardCases([x]), booking: booked.run, autoid: x });
      await bed.handIn(compile);
      const stopped = await bed.stop(compile, { at: 'merging' });
      const heldAfter = await bed.held();
      const before = bed.gateway.calls.send;
      const later = (await bed.verify(compile)).submitted;
      return { compile, stopped, heldAfter, later, sends: { before, after: bed.gateway.calls.send } };
    } finally {
      await bed.release(booked.run).catch(() => undefined);
    }
  })();
  return quietStory;
}

/**
 * One compile on which stop is said four times: another member and the administrator name its booking before the workbook goes out, he says it while a job is on the devices and the device is still
 * working on it, the device then finishes by itself, and he says it once more.
 */
interface RunningStop {
  byOther: Stopped;
  byAdmin: Stopped;
  heldAfterOther: Array<{ key: string; holder: string; run: string }>;
  heldAfterAdmin: Array<{ key: string; holder: string; run: string }>;
  compile: Compile;
  verification: Verification;
  stopped: Stopped;
  jobAtStop: Job | undefined;
  jobAfterStop: Job | undefined;
  heldAfter: Array<{ key: string; holder: string; run: string }>;
  jobAtEnd: Job;
  sends: { atStop: number; atEnd: number };
  stoppedAtEnd: Stopped;
  heldAtEnd: Array<{ key: string }>;
}
let runningStory: Promise<RunningStop> | null = null;
function runningStop(): Promise<RunningStop> {
  runningStory ??= (async () => {
    const [x] = autoids(1);
    const booked = await bed.book();
    try {
      const compile = await bed.startCompile({ cases: standardCases([x]), booking: booked.run, autoid: x });
      await bed.handIn(compile);
      const byOther = await bed.stop(compile, { as: bed.other }), heldAfterOther = await bed.held();
      const byAdmin = await bed.stop(compile, { as: bed.admin }), heldAfterAdmin = await bed.held();
      bed.gateway.behaviour.working = true;
      const sent = bed.gateway.submissions.length;
      const verification = await bed.verify(compile);
      await waitUntil(() => bed.gateway.submissions.length > sent, '工作簿发到了设备上');
      const jobAtStop = (await bed.jobs(verification.run)).at(-1);
      const stopped = await bed.stop(compile, { at: 'waiting' });
      const jobAfterStop = (await bed.jobs(verification.run)).at(-1);
      const heldAfter = await bed.held();
      const atStop = bed.gateway.submissions.length;
      bed.gateway.behaviour.working = false;
      const jobAtEnd = await bed.settle(verification), atEnd = bed.gateway.submissions.length;
      const stoppedAtEnd = await bed.stop(compile, { at: 'waiting' });
      return { byOther, byAdmin, heldAfterOther, heldAfterAdmin, compile, verification, stopped, jobAtStop, jobAfterStop, heldAfter, jobAtEnd, sends: { atStop, atEnd }, stoppedAtEnd, heldAtEnd: await bed.held() };
    } finally {
      bed.gateway.behaviour.working = false;
      await bed.release(booked.run).catch(() => undefined);
    }
  })();
  return runningStory;
}

test('S12-17 他说停就停：设备上没有在跑的作业时，回答写明停在哪一步、设备上没有没跑完的、测试环境已经释放', T, async () => {
  const s = await quietStop();
  const said = s.stopped.said;
  assert.ok(said !== null, noStop(s.stopped));
  assert.ok((said.stopped_at_step ?? '').length > 0, '写明停在哪一步：' + JSON.stringify(said));
  assert.deepEqual(said.active_remote_jobs, [], '写明设备上没有没跑完的：' + JSON.stringify(said));
  assert.notEqual(said.active_remote_jobs_unknown, true, '回答说得清设备上有没有在跑的，没有含糊过去：' + JSON.stringify(said));
  assert.equal(said.environment_released, true, '写明测试环境已经释放：' + JSON.stringify(said));
  assert.deepEqual(said.lines, ['测试环境的预订已释放。'], '人读的文字里写明环境已经释放：' + JSON.stringify(said));
});

test('S12-17 他说停就停：停了以后，Hub 里的测试环境确实放出来了，再往设备上发也发不出去', T, async () => {
  const s = await quietStop();
  assert.deepEqual(s.heldAfter, [], '停下以后没有人占着测试环境：' + JSON.stringify(s.heldAfter));
  assert.ok((s.later.dispatch ?? []).length > 0 && (s.later.dispatch ?? []).every((note) => (note as { outcome?: string }).outcome === 'not_dispatched'), '停了以后再提交工作簿，没有发到设备：' + JSON.stringify(s.later.dispatch));
  assert.equal(s.sends.after, s.sends.before, '没有再向设备发任何东西');
});

test('S12-17 他说停就停：停在不同的步骤，回答里写的步骤也不同', T, async () => {
  const quiet = (await quietStop()).stopped.said?.stopped_at_step;
  const running = (await runningStop()).stopped.said?.stopped_at_step;
  assert.ok(typeof quiet === 'string' && quiet.length > 0 && typeof running === 'string' && running.length > 0, '两次都写明停在哪一步：' + JSON.stringify([quiet, running]));
  assert.notEqual(quiet, running, '一次停在工作簿发出去之前，一次停在等设备跑完，写的步骤不能一样：' + JSON.stringify([quiet, running]));
});
test('S12-17 他中途停下时设备上已经有一份在跑：回答写明那一份还在跑，是哪一次运行的哪一个作业', T, async () => {
  const s = await runningStop();
  assert.equal(s.jobAtStop?.ended, null, '准备：停下的时候，设备上确有一份没跑完的');
  const said = s.stopped.said;
  assert.ok(said !== null, noStop(s.stopped));
  const jobs = said.active_remote_jobs ?? [];
  assert.equal(jobs.length, 1, '写明设备上还有一份在跑：' + JSON.stringify(said));
  assert.equal(jobs[0]?.run, s.verification.run, '写明是哪一次运行');
  assert.equal(jobs[0]?.job, s.jobAtStop?.job, '写明是哪一个作业');
});

test('S12-17 他中途停下时设备上已经有一份在跑：回答照实说测试环境没有释放，Hub 里预订也确实还在他名下', T, async () => {
  const s = await runningStop();
  const said = s.stopped.said;
  assert.ok(said !== null, noStop(s.stopped));
  assert.equal(said.environment_released, false, '写明测试环境没有释放：' + JSON.stringify(said));
  assert.ok(s.heldAfter.length > 0 && s.heldAfter.every((row) => row.run === s.compile.booking && row.holder === bed.member.user.name), '预订还在他名下：' + JSON.stringify(s.heldAfter));
});

test('S12-17 他中途停下时设备上已经有一份在跑：停就停了，不等它跑完；它不被中断，跑完以后结果照常留在 Hub 里，停下以后没有再往设备上发', T, async () => {
  const s = await runningStop();
  assert.ok(s.stopped.said !== null, noStop(s.stopped));
  assert.equal(s.jobAfterStop?.ended, null, '回答出来的时候，那一份还在跑，没有等它');
  assert.equal(s.jobAtEnd.ended, 'done', '设备跑完以后，Hub 收下了结果：' + JSON.stringify([s.jobAtEnd.ended, s.jobAtEnd.outcome]));
  assert.deepEqual((s.jobAtEnd.rows ?? []).map((row) => row.verdict), ['pass'], '那一条的结果留在 Hub 里');
  assert.equal(s.sends.atEnd, s.sends.atStop, '停下以后没有再向设备发任何东西');
});

// The booking is his: whoever else names it in a stop can neither give it back nor be told it was given back.
test('S12-17 别的成员拿他的预订去停：放不掉他的测试环境，答复也不会说成已经释放', T, async () => {
  const s = await runningStop();
  assert.ok(s.heldAfterOther.length > 0 && s.heldAfterOther.every((row) => row.holder === bed.member.user.name), '他的预订还在他名下：' + JSON.stringify(s.heldAfterOther));
  assert.ok(s.byOther.said !== null, noStop(s.byOther));
  assert.notEqual(s.byOther.said.environment_released, true, '预订没有放掉，不能说已经释放：' + JSON.stringify(s.byOther.said));
  assert.notEqual(s.byOther.said.booking?.state, 'released', '预订没有放掉，不能说已经释放：' + JSON.stringify(s.byOther.said));
});

test('S12-17 管理员拿他的预订去停：放不掉他的测试环境，答复也不会说成已经释放', T, async () => {
  const s = await runningStop();
  assert.ok(s.heldAfterAdmin.length > 0 && s.heldAfterAdmin.every((row) => row.holder === bed.member.user.name), '他的预订还在他名下：' + JSON.stringify(s.heldAfterAdmin));
  assert.ok(s.byAdmin.said !== null, noStop(s.byAdmin));
  assert.notEqual(s.byAdmin.said.environment_released, true, '预订没有放掉，不能说已经释放：' + JSON.stringify(s.byAdmin.said));
  assert.notEqual(s.byAdmin.said.booking?.state, 'released', '预订没有放掉，不能说已经释放：' + JSON.stringify(s.byAdmin.said));
});

// ================================================================ S09-6, S09-7, S09-8: starting a compile

const everything = (compile: Compile): string => JSON.stringify({ recomposition: compile.recomposition?.started, recomposing: compile.recomposing?.out, started: compile.started });

test('S09-6 脑图里个别原始用例的编号重复：开始前把这几条列出来，其余照常编', T, async () => {
  const [good, twice] = autoids(2);
  const cases = [
    { key: 'g', autoid: good, title: '编号没问题的用例', step: GOOD_STEP, expected: '合成健康检查生效' },
    { key: 'd1', autoid: twice, title: '编号重复的用例甲', step: GOOD_STEP, expected: '合成健康检查生效' },
    { key: 'd2', autoid: twice, title: '编号重复的用例乙', step: GOOD_STEP, expected: '合成健康检查生效' },
  ];
  const booked = await bed.book();
  try {
    const compile = await bed.startCompile({ cases, booking: booked.run });
    assert.equal(compile.started.call_result, 'ok', '整张脑图没有被拒绝，其余的照常编：' + JSON.stringify(compile.started.errors).slice(0, 500));
    assert.ok(compile.items.has(good), '编号没问题的这条在这次编译里');
    const words = everything(compile);
    for (const title of ['编号重复的用例甲', '编号重复的用例乙']) assert.ok(words.includes(title), '开始前列出了 ' + title + '：' + words.slice(0, 800));
  } finally {
    await bed.release(booked.run);
  }
});

test('S09-6 脑图里个别原始用例没有编号：开始前把这几条列出来，其余照常编', T, async () => {
  const [good] = autoids(1);
  const cases = [
    { key: 'g', autoid: good, title: '编号没问题的用例', step: GOOD_STEP, expected: '合成健康检查生效' },
    { key: 'n', title: '没有编号的用例', step: GOOD_STEP, expected: '合成健康检查生效' },
  ];
  const booked = await bed.book();
  try {
    const compile = await bed.startCompile({ cases, booking: booked.run });
    assert.equal(compile.started.call_result, 'ok', '整张脑图没有被拒绝：' + JSON.stringify(compile.started.errors).slice(0, 500));
    assert.deepEqual([...compile.items.keys()], [good], '其余的照常编');
    assert.ok(everything(compile).includes('没有编号的用例'), '开始前列出了没有编号的这条：' + everything(compile).slice(0, 800));
  } finally {
    await bed.release(booked.run);
  }
});

// The compact recomposition hand-in must carry the declared specification evidence
// with its actual submission. A writer must receive all conditions and rewrites
// of the same action in their original order, from the accepted record alone.
test('S09-7 续 规格书依据逐字绑定，同一动作的多个前提和改写经 Hub 受理后完整交给写手', { ...T, timeout: 600_000 }, async (t) => {
  const ids = autoids(2), cases = standardCases(ids).map(one => ({ ...one, title: '合成需求 ' + SPEC_PAGE.requirement + ' 健康检查 ' + one.key }));
  const specBody = '# 合成规格书\n\n' + SPEC_PAGE.header + '\n| 标题 | 合成健康检查 |\n\n' +
    '配置之前确认测试池已建立。使用 widget health interval 设置间隔，随后使用 show health 读取间隔。\n';
  const spec = [{ file: SPEC_PAGE.file, requirement: SPEC_PAGE.requirement, spec_quote: SPEC_PAGE.header, subject_quote: '合成需求 ' + SPEC_PAGE.requirement }];
  const specDigest = sha256(Buffer.from(specBody)), specRef = 'src:' + specDigest;
  const booked = await bed.book();
  assert.equal(booked.answer.isError, false, booked.answer.text);
  bed.rewriteSpec(specBody);
  try {
    type Atom = { id: string; kind: string; reference: string; text: string };
    type RecomposeItem = { id: string; fields: { case_id: string; source_ref: string; node: string; atoms: Atom[] } };
    type RecordClaim = { grounds?: string[]; data: Record<string, unknown> };
    const action = (item: RecomposeItem): Atom => item.fields.atoms.find(atom => atom.kind === 'action')!;
    const expectation = (item: RecomposeItem): Atom => item.fields.atoms.find(atom => atom.kind === 'expectation')!;
    const simple = (item: RecomposeItem, sources: string[] = [action(item).reference]) => ({
      item: item.id,
      method: { kind: 'declared', text: '配置健康检查命令并核对预期输出', sources, basis: '合成用例步骤和预期输出' },
    });
    const opened = async (bind: boolean) => {
      const opened = await bed.openByTool({ cases, booking: booked.run, ...(bind ? { spec } : {}) });
      assert.equal(opened.code, 0, (opened.stdout + opened.stderr).slice(0, 600));
      const run = String(opened.record?.recompose_run), plan = String(opened.record?.plan_run);
      const frozen = await bed.runRecord(run);
      const items = (frozen.items as RecomposeItem[]);
      assert.deepEqual(items.map(item => item.fields.case_id), ids);
      const evidence = (frozen.sources as Array<{ slot: string; role: string; reference: string }>).filter(source => source.slot === 'evidence');
      assert.deepEqual(evidence.map(source => [source.role, source.reference]), bind ? [['expected', specRef]] : []);
      return { run, plan, folder: opened.folder, items };
    };
    const submit = async (open: Awaited<ReturnType<typeof opened>>, files: Record<string, unknown>[]) => {
      const path = join(open.folder, 'compact-records');
      await mkdir(path);
      for (const [index, file] of files.entries()) await writeFile(join(path, index + '.json'), JSON.stringify(file));
      // This is the installed recompose pack's own submit-records tool. It reads
      // the real frozen run through /run-export and performs the MCP submission.
      const call = await bed.inFolder(open.folder, '../../recompose/tools/submit-records.ts', [
        '--hub', '%HUB_URL%', '--run', open.run, '--model', 'synthetic-scripted-model', '--records', 'compact-records',
      ], bed.member);
      const answers = (await readdir(path)).filter(name => name.startsWith('answer-') && name.endsWith('.txt'));
      assert.equal(answers.length, 1, (call.stdout + call.stderr).slice(0, 1200));
      const envelope = envelopeOf(await readFile(join(path, answers[0]!), 'utf8'));
      assert.ok(envelope, (call.stdout + call.stderr).slice(0, 1200));
      const stored = await bed.world.hub.records.store.find<Submission>({ kind: 'submission', key: 'runs.submission.run', value: open.run, newestFirst: true });
      assert.equal(stored.items.length, 1);
      const body = stored.items[0]!.body;
      assert.equal(body.run, open.run);
      return { call, envelope, body };
    };
    const claimOf = (body: Submission, id: string): RecordClaim => {
      const item = body.items.find(one => one.item === id);
      assert.ok(item?.handling === 'handled' && Array.isArray(item.slots?.record));
      return item.slots.record[0] as RecordClaim;
    };
    const notAccepted = (envelope: Record<string, unknown>, item: string, suppliedRef: string): void => {
      const status = answerStatuses(envelope).find(row => row.item === item);
      assert.ok(envelope.acceptance === 'not_accepted' ||
        (status !== undefined && status.requirements.some(row => row.requirement === 'record' && row.status !== 'satisfied')),
      JSON.stringify(envelope).slice(0, 1800));
      assert.ok(Array.isArray(envelope.errors) && envelope.errors.some(error => error?.item === item && error?.requirement === 'record' &&
        (String(error.path).includes('/grounds/') || String(error.path).includes('/method/sources') || String(error.message).includes(suppliedRef))),
      JSON.stringify(envelope.errors).slice(0, 1200));
    };

    const positive = await opened(true);
    const received = await requestHttp(bed.world.hub.port, '/run-export/' + positive.run + '/sources/' + specDigest, { headers: { authorization: 'Bearer ' + bed.member.token } });
    assert.equal(received.status, 200);
    assert.equal(received.body, specBody);
    assert.equal(sha256(Buffer.from(received.body)), specDigest);
    const [first, second] = positive.items as [RecomposeItem, RecomposeItem], a = action(first);
    assert.ok(a && expectation(first));
    const preconditions = [
      { atom_id: a.id, id: 'synthetic-pool', adjudication_state: 'settled', summary: '测试池已经建立', source_refs: [specRef, a.reference] },
      { atom_id: a.id, id: 'synthetic-observation', adjudication_state: 'settled', summary: '取得配置前后的读数依据', source_refs: [a.reference, specRef] },
    ];
    const adapted = [
      { atom_id: a.id, action: 'structural_completion', text: '明确按作者的间隔命令配置', commands: [GOOD_STEP], equivalence_reason: '保留作者的配置动作', equivalence_refs: [specRef, a.reference], load_bearing: false, conditions: ['测试池已建立'], source_of_value: a.reference },
      { atom_id: a.id, action: 'structural_completion', text: '按规格书补齐读取命令', commands: ['show health pool-a'], equivalence_reason: '保留作者的检查目标', equivalence_refs: [a.reference, specRef], load_bearing: false, conditions: ['配置之后读取'], source_of_value: a.reference },
    ];
    const filed = { ...simple(first, [a.reference, specRef]), preconditions, adapted,
      slots: [{ atom_id: expectation(first).id, knowledge_location: 'recomposable_from_elsewhere', evidence_refs: [specRef] }],
    };
    const submitted = await submit(positive, [filed, simple(second)]);
    assert.equal(submitted.call.code, 0, (submitted.call.stdout + submitted.call.stderr).slice(0, 1200));
    assert.equal(submitted.envelope.acceptance, 'accepted');
    // Exactly one specification ground is handed in, despite all its uses in
    // method, expected result, preconditions and adapted actions.
    assert.deepEqual(claimOf(submitted.body, first.id).grounds, [specRef]);
    const result = await bed.world.hub.hub.runs.getResult(bed.member.principal, positive.run);
    assert.ok(result && result.result.acceptance === 'accepted');
    const row = result.result.partitions.accepted.find(item => item.item === first.id);
    assert.ok(row, JSON.stringify(result.result.errors).slice(0, 1500));
    const requirement = row.requirements.find(requirement => requirement.requirement === 'record');
    assert.equal(requirement?.status, 'satisfied');
    const accepted = requirement!.claims.find(claim => claim.warrant.producer === 'model' && claim.statement.data?.schema === 'recompose-record@2');
    assert.ok(accepted);
    assert.equal(accepted.validity.status, 'valid');
    assert.ok(accepted.grounds.includes(specRef));
    assert.ok(accepted.validity.bound.includes(specDigest));
    assert.ok(accepted.resolutions?.some(resolution => resolution.pointer.endsWith('/grounds/0') &&
      resolution.resolution === 'resolved' && resolution.references.includes(specRef)));
    const data = accepted.statement.data!;
    assert.deepEqual(data.test_case_identifier, { id: first.fields.case_id, source_ref: first.fields.source_ref, node: first.fields.node });

    const parts = (record: any) => {
      const condition = record.preconditions.find((entry: { atom_id: string }) => entry.atom_id === a.id);
      const changed = record.test_inputs.actions.find((entry: { atom_id: string }) => entry.atom_id === a.id).adaptation;
      assert.ok(condition && Array.isArray(condition.parts));
      assert.deepEqual(condition.parts.map((part: any) => ({ id: part.id, atom_id: part.atom_id, summary: part.summary, source_refs: part.source_refs, adjudication_state: part.adjudication_state })),
        preconditions.map((part) => ({ id: part.id, atom_id: part.atom_id, summary: part.summary, source_refs: part.source_refs, adjudication_state: part.adjudication_state })));
      assert.ok(changed && Array.isArray(changed.parts));
      assert.deepEqual(changed.parts.map((part: any) => ({
        action: part.action, adapted_text: part.adapted_text, commands: part.commands, equivalence_reason: part.equivalence_reason,
        equivalence_refs: part.equivalence_refs, load_bearing: part.load_bearing, conditions: part.conditions, source_of_value: part.source_of_value,
      })), adapted.map(({ atom_id: _atom, text, ...rest }) => ({ ...rest, adapted_text: text })));
    };
    parts(data);

    // Pull the real writer's input after the recomposition was accepted. The
    // late result and writer record are written by the actual download tool.
    const fetched = await bed.inFolder(positive.folder, 'download-run.ts', ['--hub', '%HUB_URL%', '--run', positive.plan, '--out', 'writer-run'], bed.member);
    assert.equal(fetched.code, 0, (fetched.stdout + fetched.stderr).slice(0, 1200));
    const writerItemsPath = join(positive.folder, 'writer-run', 'items');
    let writerFile: string | undefined;
    for (const name of await readdir(writerItemsPath)) {
      if (!/^\d+\.json$/.test(name)) continue;
      const item = JSON.parse(await readFile(join(writerItemsPath, name), 'utf8'));
      if (item.fields?.autoid === first.fields.case_id) writerFile = name;
    }
    assert.ok(writerFile);
    const proof = JSON.parse(await readFile(join(positive.folder, 'writer-run', 'records', writerFile), 'utf8'));
    assert.equal(proof.record_sha256, recordSha256(data));
    assert.deepEqual(proof.record, data);
    parts(proof.record);

    // On another run of the exact same source, make the second case cite the
    // first case's original atom. The real compact hand-in must not authorize
    // that fragment as a specification ground.
    const wrong = await opened(true);
    assert.deepEqual(wrong.items.map(item => item.fields.source_ref), positive.items.map(item => item.fields.source_ref));
    const otherRef = action(wrong.items[0]!).reference, wrongItem = wrong.items[1]!;
    assert.ok(!wrongItem.fields.atoms.some(atom => atom.reference === otherRef));
    const wrongFiled = await submit(wrong, [simple(wrong.items[0]!), simple(wrongItem, [otherRef])]);
    notAccepted(wrongFiled.envelope, wrongItem.id, otherRef);
    assert.ok(!(claimOf(wrongFiled.body, wrongItem.id).grounds ?? []).includes(otherRef));
    // Bypass the compact writer (only here, as an adversarial MCP input) and
    // deliberately attach the other case's exact source fragment as a ground.
    // The real Hub must still refuse this case; the fragment cannot be a bound
    // specification even though its source document is known.
    const forced = structuredClone(wrongFiled.body);
    claimOf(forced, wrongItem.id).grounds = [otherRef];
    const denied = await (await bed.connect(bed.member)).call('submit_result', forced);
    notAccepted(denied.out as unknown as Record<string, unknown>, wrongItem.id, otherRef);
    t.diagnostic(JSON.stringify({ rejectedGround: otherRef, errors: denied.out.errors.filter(error => error.item === wrongItem.id).map(error => ({
      code: error.code, path: error.path, requirement: error.requirement,
    })) }));

    // A specification that another run is bound to is no authority for a run that did not bind it, even though the object exists in the Hub: the case that cites it is not satisfied, and the answer says that the run has no such source.
    const apart = await opened(false);
    const cited = await submit(apart, [simple(apart.items[0]!), simple(apart.items[1]!, [specRef])]);
    notAccepted(cited.envelope, apart.items[1]!.id, specRef);
    assert.ok(!answerStatuses(cited.envelope).some(row => row.item === apart.items[1]!.id &&
      row.requirements.some(requirement => requirement.requirement === 'record' && requirement.status === 'satisfied')));
    assert.ok(!(claimOf(cited.body, apart.items[1]!.id).grounds ?? []).includes(specRef));

    // Nor is one that the same user has read by himself, which he can read and the other readers of the run cannot.
    const readBefore = await (await bed.connect(bed.member)).call('start_run', { pack: 'source-read', inputs: { manual_file: { external: SPEC_PAGE.file } } });
    assert.equal(readBefore.isError, false, readBefore.text);
    const unbound = await opened(false);
    const absent = await submit(unbound, [simple(unbound.items[0]!), simple(unbound.items[1]!, [specRef])]);
    // The whole result is refused at the audience check. Per-item diagnostics
    // must not disclose a specification that this run cannot read.
    assert.equal(absent.envelope.acceptance, 'not_accepted');
    assert.deepEqual((absent.envelope.errors as Array<{code: string}>).map(error => error.code), ['RESULT_GROUNDS_UNREADABLE']);
    assert.ok(!JSON.stringify(absent.envelope.errors).includes(specRef));
    assert.ok(!answerStatuses(absent.envelope).some(row => row.item === unbound.items[1]!.id &&
      row.requirements.some(requirement => requirement.requirement === 'record' && requirement.status === 'satisfied')));
    assert.ok(!(claimOf(absent.body, unbound.items[1]!.id).grounds ?? []).includes(specRef));
  } finally {
    bed.rewriteSpec();
    await bed.release(booked.run);
  }
});

test('S09-7 脑图很大，有上百条原始用例：自动分批，不用使用者指定怎么分（一次开始，不被拒绝）', { ...T, timeout: 290_000 }, async () => {
  const booked = await bed.book();
  try {
    const compile = await bed.startCompile({ cases: standardCases(autoids(100)), booking: booked.run });
    assert.equal(compile.started.call_result, 'ok', '上百条不被拒绝，也不要使用者自己拆脑图：' + JSON.stringify(compile.started.errors).slice(0, 600));
  } finally {
    await bed.release(booked.run);
  }
});

// Under decision 217 this replaces the numeric timing story. The integration decision of 2026-12-12
// keeps the batch counts and requires unknown elapsed time when no measurement is available.
test('S09-7 上百条原始用例开编译时给出完整批次，没有耗时依据时保留未知', { ...T, timeout: 290_000 }, async () => {
  const ids = autoids(100), booked = await bed.book();
  try {
    const opened = await bed.openByTool({ cases: standardCases(ids), booking: booked.run });
    assert.equal(opened.code, 0, (opened.stdout + opened.stderr).slice(0, 600));
    assert.equal(opened.record?.items, ids.length);
    assert.deepEqual(opened.record?.batches?.flatMap(b => b.cases), ids);
    const size = DISPATCH.batch_items;
    assert.deepEqual(opened.record?.batches?.map(b => b.count), Array.from({ length: Math.ceil(ids.length / size) }, (_, k) => Math.min(size, ids.length - k * size)));
    assert.equal(opened.record?.estimated_minutes, undefined);
    assert.match(opened.stdout, /预计时长未知/);
    assert.doesNotMatch(opened.stdout, /预计[^\n]{0,40}?\d+\s*(分钟|小时)/);
  } finally {
    await bed.release(booked.run);
  }
});

// Which specifications belong to a compile is for the user to say. Until case-compile 3.52.0 a file was bound only with the number of its requirement, in a line of the file and one of the mind map; a mind map without a number was
// compiled by the manual alone. A file that the store does not have opens nothing, and the failure names it.
test('S09-7 续 用户点名规格书：脑图没有写需求号也绑定，用例重组读得到它；手册库里没有这份时不开运行，写明是哪一份', { ...T, timeout: 290_000 }, async () => {
  const [id] = autoids(1);
  const cases = standardCases([id]);
  assert.ok(!JSON.stringify(cases).includes(SPEC_PAGE.requirement), '脑图里没有这份规格书的需求号');
  const booked = await bed.book();
  try {
    const refused = await bed.openByTool({ cases, booking: booked.run, spec: [{ file: SPEC_PAGE.file }, { file: 'manual:file:spec/absent.md' }] });
    assert.equal(refused.code, 65, '手册库里没有这份，不开运行：' + (refused.stdout + refused.stderr).slice(0, 600));
    assert.equal(refused.record, null, '没有绑定规格书就不开运行');
    assert.ok((refused.stdout + refused.stderr).includes('"kind":"specification_unreadable","what":"spec/absent.md"'), '写明是哪一份读不到：' + (refused.stdout + refused.stderr).slice(0, 900));
    const opened = await bed.openByTool({ cases, booking: booked.run, spec: [{ file: SPEC_PAGE.file }] });
    assert.equal(opened.code, 0, '开始编译这一步没有成功：' + (opened.stdout + opened.stderr).slice(0, 600));
    assert.deepEqual(opened.record?.spec, [SPEC_PAGE.file]);
    const exported = await requestHttp(bed.world.hub.port, '/run-export/' + String(opened.record?.recompose_run) + '/run', { headers: { authorization: 'Bearer ' + bed.member.token } });
    assert.equal(exported.status, 200, exported.body.slice(0, 300));
    const sources = (JSON.parse(exported.body) as { run: { sources: Array<{ slot: string; reference: string }> } }).run.sources;
    const bound = sources.filter((source) => source.slot === 'evidence');
    assert.equal(bound.length, 1, '用例重组运行绑定了这份规格书：' + JSON.stringify(sources));
    const served = await fetch('http://127.0.0.1:' + bed.world.hub.port + '/run-export/' + String(opened.record?.recompose_run) + '/sources/' + bound[0].reference.replace(/^src:/, '').split('/')[0], { headers: { authorization: 'Bearer ' + bed.member.token } });
    assert.equal(await served.text(), SPEC_PAGE.body, '用例重组下载得到规格书原文');
  } finally {
    await bed.release(booked.run);
  }
});

test('S09-7 脑图很大，有上百条原始用例：自动分批，不用使用者指定；几批合起来正好是这上百条，每条只在一批里', { ...T, timeout: 290_000 }, async () => {
  const ids = autoids(100);
  const booked = await bed.book();
  try {
    const opened = await bed.openByTool({ cases: standardCases(ids), booking: booked.run });
    assert.equal(opened.code, 0, '开始编译这一步没有成功，也就没有分批。开始工具的原话：' + (opened.stdout + opened.stderr).slice(0, 600));
    const batches = opened.record?.batches ?? [];
    assert.ok(batches.length > 1, '一次装不下的，自动分成不止一批：' + JSON.stringify(batches.map((one) => one.count)));
    assert.deepEqual(batches.flatMap((one) => one.cases).sort(), ids.slice().sort(), '几批合起来正好是这上百条，没有重复，没有漏的');
  } finally {
    await bed.release(booked.run);
  }
});

test('S09-8 编译不绑定某一个大模型：他中途换了客户端和模型，用同一个运行接着做，已有的结果都在', T, async () => {
  const [a, b] = autoids(2);
  const booked = await bed.book();
  try {
    const compile = await bed.startCompile({ cases: standardCases([a, b]), booking: booked.run });
    const first = await bed.handIn(compile, {}, { session: 'story-client-one', model: 'scripted-model-one', identity: { model_id: 'story-model-one', model_family_id: 'story-family-one' } });
    assert.equal(first.acceptance, 'accepted', said(first).slice(0, 300));
    // another client, another model: the same run goes on, one of the plans is written again
    const second = await bed.handIn(compile, { [b]: { step: 'widget health interval pool-a 59' } }, { session: 'story-client-two', model: 'scripted-model-two', identity: { model_id: 'story-model-two', model_family_id: 'story-family-two' } });
    assert.equal(second.acceptance, 'accepted', said(second).slice(0, 300));
    assert.equal(second.result?.run, compile.planRun, '还是同一个运行');
    for (const id of [a, b]) assert.equal(placed(second, compile.items.get(id)!)?.partition, 'accepted', id + ' 的结果都在');
    assert.ok(first.record !== undefined && (await bed.read(first.record)) !== null, '换模型之前的结果还读得到');
  } finally {
    await bed.release(booked.run);
  }
});

// ================================================================ S12-22: when it is over, the test environment is released

test('S12-22 编译正常结束（全部跑通）：测试环境自动释放，不用他再说一遍', T, async () => {
  const cases = standardCases(autoids(2));
  const booked = await bed.book();
  try {
    const compile = await bed.startCompile({ cases, booking: booked.run });
    await bed.handIn(compile);
    const verification = await bed.verify(compile);
    await bed.settle(verification);
    assert.ok((await bed.held()).length > 0, '交付之前，环境还是他占着');
    const delivery = await bed.deliver(compile, [verification.run], {});
    assert.equal(delivery.code, 0, delivery.stderr + JSON.stringify(delivery.out.hints));
    assert.deepEqual(delivery.summary?.totals, { cases: 2, accepted: 2, failed: 0, unsettled: 0, unrun: 0 });
    assert.deepEqual(await bed.held(), [], '交付完成，环境已经释放');
    assert.equal((delivery.out.booking as { state?: string } | undefined)?.state, 'released');
  } finally {
    await bed.release(booked.run).catch(() => undefined);
  }
});

test('S12-22 编译被中途停下（设备上没有在跑的作业）：测试环境自动释放，不用他另外说释放，答复里说明已经释放', T, async () => {
  const s = await runningStop();
  assert.equal(s.jobAtEnd.ended, 'done', '准备：停下的时候，发到设备上的那一份已经跑完');
  assert.ok(s.stoppedAtEnd.said !== null, noStop(s.stoppedAtEnd));
  assert.deepEqual(s.heldAtEnd, [], 'Hub 里测试环境已经释放：' + JSON.stringify(s.heldAtEnd));
  assert.equal(s.stoppedAtEnd.said.environment_released, true, '答复里说明已经释放：' + JSON.stringify(s.stoppedAtEnd.said));
});

test('S12-22 编译被中途停下（还没有往设备上发）：测试环境自动释放，不用他另外说释放', T, async () => {
  const s = await quietStop();
  assert.ok(s.stopped.said !== null, noStop(s.stopped));
  assert.deepEqual(s.heldAfter, [], 'Hub 里测试环境已经释放：' + JSON.stringify(s.heldAfter));
  assert.equal(s.stopped.said.environment_released, true, '答复里说明已经释放：' + JSON.stringify(s.stopped.said));
});
