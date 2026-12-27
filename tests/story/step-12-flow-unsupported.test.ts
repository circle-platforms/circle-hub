// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): what becomes of a case that the device refuses. A case the
// specification says is unsupported is recomposed, written and executed once like any other; when the device confirms it, the next round stops that case
// at once and keeps the fact, and the delivery says so with the device's own words (the owner's answer of 2026-12-20, item 8). A case whose command the
// device rejects goes to its writer with what the device said.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-unsupported.test.ts
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { CLOSING } from '../../packs/workflow/case-compile/functions/delivery.ts';
import { COMPILE_SKIP, GOOD_STEP, autoids, caseCause, standardCases } from './support/compile.ts';
import { bed, json } from './support/flow-bed.ts';
import { runCompileFlow, type FlowRun } from './support/flow.ts';

const skip = COMPILE_SKIP;

/** One launch for the three stories below: five cases, of which the first passes at once and the others fail their first round, each for another reason. Until 2026-12-26 each story launched a compile of its own. */
interface Finished { ran: FlowRun; ids: string[]; /** The specification says it is unsupported. */ stopped: string; /** Its writer changes the method that sends the rejected command. */ changed: string; /** Its writer sends the rejected command again. */ repeated: string; /** Its check did not pass. */ failed: string; delivery: string }
let launch: Promise<Finished> | undefined;
const finished = (): Promise<Finished> => (launch ??= (async () => {
  const ids = autoids(5), [, stopped, changed, repeated, failed] = ids as [string, string, string, string, string];
  // The December 20 rehearsal included a Python traceback in a host session. Its caret must not override the device's refusal.
  bed.gateway.behaviour.sessions = new Map([[stopped, { 'client0.txt': 'client0# python3 probe.py\n  File "probe.py", line 1\n    misspelled source\n    ^\nSyntaxError: invalid syntax' }]]);
  const ran = await runCompileFlow(bed, { cases: standardCases(ids), unsupported: [{ batch: 1, at: 1 }], fail: [
    { batch: 1, at: 2, rounds: 1, rejected: 'change_call' },
    { batch: 1, at: 3, rounds: 1, rejected: 'repeat_call' },
    { batch: 1, at: 4, rounds: 1 },
  ] });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动走到交付，没有一条命令失败：' + JSON.stringify([ran.result.reason ?? ran.result, failedCommands]).slice(0, 2000));
  assert.deepEqual([...ran.failed].sort(), [stopped, changed, repeated, failed], '设备第一轮拒绝了四条');
  assert.deepEqual(ran.result.totals, { cases: 5, accepted: 4, failed: 1, unsettled: 0, unrun: 0 });
  const delivery = isAbsolute(String(ran.result.delivery)) ? String(ran.result.delivery) : join(ran.folder, String(ran.result.delivery));
  return { ran, ids, stopped, changed, repeated, failed, delivery };
})());
const calls = (ran: FlowRun, stage: string, id: string): number => ran.agents.filter((label) => label.startsWith(stage + ' ') && label.endsWith(id)).length;

test('S12 整条流程：规格书写明不支持的用例照常写好、测试执行一次，设备输出一致后下一轮不再返工，交付报告写明这个事实和设备原话', { skip, timeout: 1_500_000 }, async () => {
  const { ran, stopped, delivery } = await finished();
  const state = json(join(ran.folder, 'pipeline.json'));
  const returned = json(join(ran.folder, 'returns-1', 'index.json')).jobs.at(-1).rows.find((one: any) => one.item === stopped);
  assert.equal(typeof returned.sessions['client0.txt'], 'string');
  assert.deepEqual(returned.syntax_rejected, []);

  // written once, executed once, analysed once; no second round for it, the rest are verified together
  assert.deepEqual([calls(ran, '编写', stopped), calls(ran, '失败分析', stopped)], [1, 1], '它只写了一次，做了一次失败分析');
  assert.deepEqual(ran.sent.map((one) => one.ids.includes(stopped)), [true, false, false], '第一轮发到设备，之后的测试执行里没有它');
  const kept = state.cases.find((one: any) => one.autoid === stopped);
  assert.deepEqual([kept.stage, kept.excluded, kept.device_rounds], ['excluded', CLOSING.unsupported, 1], '它在状态里带着原因停下');
  const marked = json(join(ran.folder, 'records-accepted', kept.recompose.index + '.json'));
  assert.equal(marked.open_issues[0].specification_unsupported, true, 'Hub 受理的重组记录里有登记的标记');

  // the delivery: the others in one workbook, and why this case did not pass
  assert.ok(existsSync(join(delivery, 'case.xlsx')), '其余用例在 case.xlsx 里');
  const summary = json(join(delivery, 'delivery.json')), row = summary.cases.find((one: any) => one.autoid === stopped);
  assert.deepEqual([row.closing, row.closing_label, row.unsupported, summary.closings.unsupported, summary.incomplete], ['unsupported', CLOSING.unsupported, { statement: '合成规格书写明：这个组件不支持健康检查间隔' }, 1, false]);
  // one sentence in the report, that of the analysis; what it rests on is in delivery.json: what the recomposition recorded of the specification and what the device said
  assert.equal(caseCause(readFileSync(join(delivery, 'delivery_report.md'), 'utf8'), stopped), '设备不支持合成的健康检查间隔。');
  assert.deepEqual([row.root_cause, row.root_cause_by], ['设备不支持合成的健康检查间隔。', 'model']);
  assert.ok(row.model_claims.evidence.includes('synthetic interval was not applied on pool-a ' + stopped), JSON.stringify(row.model_claims));
  assert.deepEqual(await bed.held(), [], '测试环境已释放');
});

test('S12 整条流程：同一轮里一条规格书写明不支持的用例得到设备输出的确认、另一条照常没通过：前者停下，后者照常返工，两条都在交付报告里', { skip, timeout: 1_500_000 }, async () => {
  const { ran, ids, stopped, failed, delivery } = await finished();
  assert.deepEqual([calls(ran, '编写', failed), calls(ran, '失败分析', failed), calls(ran, '编写', stopped)], [2, 1, 1], '没通过的那一条多写了一次，规格书写明不支持的那一条没有');
  assert.deepEqual(ran.submissions, [ids.length, 3, ids.length - 1], '第二轮发到设备的是返工的三条，之后四条整份执行一次，没有那条停下的');
  const state = json(join(ran.folder, 'pipeline.json'));
  const rows = Object.fromEntries(state.cases.map((one: any) => [one.autoid, [one.stage, one.prior?.length ?? 0]]));
  assert.deepEqual([rows[stopped], rows[failed]], [['excluded', 0], ['ready', 1]], 'the stopped case was never given a rework round, the other was given one');
  const summary = json(join(delivery, 'delivery.json'));
  assert.deepEqual([summary.closings.unsupported, summary.cases.find((one: any) => one.autoid === stopped).closing, summary.cases.find((one: any) => one.autoid === failed).status], [1, 'unsupported', 'accepted']);
});

// M8 (2026-12-20): a device rejected a command at a configuration prompt. The writer changed the method that sends the line,
// but the old gate compared only the text and refused the corrected plan. This story exercises the real download, analysis,
// rework, gate, next execution and delivery path using the story bed and scripted models.
test('S12 the device refuses a command: the writer that changes the call and the one that sends it again are both told what the device said, both plans run, and both cases are delivered', { skip, timeout: 900_000 }, async () => {
  const { ran, changed, repeated, delivery } = await finished();
  const state = json(join(ran.folder, 'pipeline.json'));
  const cases = [changed, repeated].map(id => state.cases.find((row: any) => row.autoid === id));
  assert.ok(cases.every(Boolean));
  // One genuine device failure authorizes one new writing assignment for each case. The
  // same call sent again is no refusal of the check: until 2026-12-23 it was, and of 18
  // such refusals 2 were right.
  const writes = cases.map(row => ran.agents.filter(label => label.split(' ').slice(0, 2).join(' ') === '编写 ' + row.k).length);
  assert.deepEqual(writes, [2, 2], JSON.stringify([ran.result, ran.agents]).slice(0, 1800));
  const summary = json(join(delivery, 'delivery.json'));
  assert.deepEqual([changed, repeated].map(id => [summary.cases.find((one: any) => one.autoid === id).status, ran.sent.map(one => one.ids.includes(id))]), Array(2).fill(['accepted', [true, true, true]]), 'both plans of each case ran');
  for (const row of cases) {
    const rejection = row.prior_rejections[0];
    assert.deepEqual([rejection.source, rejection.round, rejection.normalized_command, rejection.sent_through],
      ['syntax_rejected', 1, GOOD_STEP, [{ object: 'widget-seat', method: 'configure' }]]);
    assert.equal(row.prior[0].attribution, 'producer_error');
  }
  const returned = json(join(ran.folder, 'returns-1', 'index.json')).jobs.at(-1).rows.filter((row: any) => [changed, repeated].includes(row.item));
  assert.equal(returned.length, 2);
  for (const row of returned) {
    assert.equal(row.syntax_rejected[0].command, GOOD_STEP);
    assert.equal(row.syntax_rejected[0].prompt, 'DEMO(config)#');
    assert.equal(row.syntax_rejected[0].token, GOOD_STEP.split(' ').at(-1));
  }
  for (const [at, row] of cases.entries()) {
    const plan = json(join(ran.folder, 'cases', row.k, 'ready', row.plan.index + '.json'));
    assert.deepEqual([row.stage, plan.slots.plan[0].data.steps[0].method], ['ready', at === 0 ? 'inspect' : 'configure']);
    assert.ok(readFileSync(join(ran.folder, 'tasks', 'write', row.k + '-r2-1.md'), 'utf8').includes('DEMO(config)# ' + GOOD_STEP), 'the task says at which prompt the device refused the command');
  }
  assert.ok(existsSync(join(delivery, 'case.xlsx')));
});
