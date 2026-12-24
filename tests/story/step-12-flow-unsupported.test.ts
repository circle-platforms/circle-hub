// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): a case the specification says is unsupported is recomposed,
// written and executed once like any other; when the device confirms it, the next round stops that case at once and keeps the fact, and the delivery says
// so with the device's own words (the owner's answer of 2026-12-20, item 8).
//
// Run: TZ=UTC node --test tests/story/step-12-flow-unsupported.test.ts
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { CLOSING } from '../../packs/workflow/case-compile/functions/delivery.ts';
import { COMPILE_SKIP, SPEC_PAGE, autoids, caseSection, standardCases } from './support/compile.ts';
import { bed, json } from './support/flow-bed.ts';
import { SPEC_UNSUPPORTED, runCompileFlow } from './support/flow.ts';

const skip = COMPILE_SKIP;
/** Their titles name the requirement of the specification that the launch binds. */
const casesOf = (ids: readonly string[]) => standardCases(ids).map((one) => ({ ...one, title: `合成需求 ${SPEC_PAGE.requirement} ${one.title}` }));

test('S12 整条流程：规格书写明不支持的用例照常写好、测试执行一次，设备输出一致后下一轮不再返工，交付报告写明这个事实和设备原话', { skip, timeout: 1_500_000 }, async () => {
  const count = 4, ids = autoids(count);
  // The December 20 rehearsal included a Python traceback in a host session. Its caret must not override the device's refusal.
  bed.gateway.behaviour.sessions = new Map([[ids[1], { 'client0.txt': 'client0# python3 probe.py\n  File "probe.py", line 1\n    misspelled source\n    ^\nSyntaxError: invalid syntax' }]]);
  const ran = await runCompileFlow(bed, { cases: casesOf(ids), unsupported: [{ batch: 1, at: 1 }] });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动走到交付，没有一条命令失败：' + JSON.stringify([ran.result.reason ?? ran.result, failedCommands]).slice(0, 2000));
  const state = json(join(ran.folder, 'pipeline.json')), stopped = ran.failed[0]!;
  assert.deepEqual(ran.failed, [ids[1]], '设备只拒绝了规格书写明不支持的那一条');
  const returned = json(join(ran.folder, 'returns-1', 'index.json')).jobs.at(-1).rows.find((one: any) => one.item === stopped);
  assert.equal(typeof returned.sessions['client0.txt'], 'string');
  assert.deepEqual(returned.syntax_rejected, []);

  // written once, executed once, analysed once; no second round for it, the rest are verified together
  const written = ran.agents.filter((label) => label.startsWith('编写 ')), analysed = ran.agents.filter((label) => label.startsWith('失败分析 '));
  assert.deepEqual([written.length, analysed.length], [count, 1], '每条用例只写了一次，只有它做了失败分析');
  assert.deepEqual(ran.submissions, [count, count - 1], '第一轮四条都发到设备，之后交付用的测试执行里没有它');
  const kept = state.cases.find((one: any) => one.autoid === stopped);
  assert.deepEqual([kept.stage, kept.excluded, kept.device_rounds], ['excluded', CLOSING.unsupported, 1], '它在状态里带着原因停下');
  const marked = json(join(ran.folder, 'records-accepted', kept.recompose.index + '.json'));
  assert.equal(marked.open_issues[0].specification_unsupported, true, 'Hub 受理的重组记录里有登记的标记');

  // the delivery: the others in one workbook, and the fact of this case with the device's words
  const delivery = isAbsolute(String(ran.result.delivery)) ? String(ran.result.delivery) : join(ran.folder, String(ran.result.delivery));
  assert.ok(existsSync(join(delivery, 'case.xlsx')), '其余用例在 case.xlsx 里');
  const summary = json(join(delivery, 'delivery.json')), row = summary.cases.find((one: any) => one.autoid === stopped);
  assert.deepEqual([row.closing, row.closing_label, row.unsupported, summary.closings.unsupported, summary.incomplete], ['unsupported', CLOSING.unsupported, { quotes: [SPEC_UNSUPPORTED], statement: '合成规格书写明：这个组件不支持健康检查间隔' }, 1, false]);
  const section = caseSection(readFileSync(join(delivery, 'delivery_report.md'), 'utf8'), stopped);
  // the facts of the case: what the recomposition recorded of the specification, what the device said, and that it is the model's judgment
  for (const fact of [SPEC_UNSUPPORTED, '合成规格书写明：这个组件不支持健康检查间隔', 'synthetic interval was not applied on pool-a ' + stopped, '未经确认']) assert.ok(section.includes(fact), fact + '\n' + section);
  assert.deepEqual(await bed.held(), [], '测试环境已释放');
});

test('S12 整条流程：同一轮里一条规格书写明不支持的用例得到设备输出的确认、另一条照常没通过：前者停下，后者照常返工，两条都在交付报告里', { skip, timeout: 1_500_000 }, async () => {
  const count = 4, ids = autoids(count);
  const ran = await runCompileFlow(bed, { cases: casesOf(ids), unsupported: [{ batch: 1, at: 1 }], fail: [{ batch: 1, at: 2, rounds: 1 }] });
  const failedCommands = ran.commands.filter((one) => one.code !== 0);
  assert.deepEqual([ran.result.status, failedCommands], ['done', []], '一次启动走到交付，没有一条命令失败：' + JSON.stringify([ran.result.reason ?? ran.result, failedCommands]).slice(0, 2000));
  assert.deepEqual([...ran.failed].sort(), [ids[1], ids[2]], '设备第一轮拒绝了两条');
  const written = ran.agents.filter((label) => label.startsWith('编写 ')), analysed = ran.agents.filter((label) => label.startsWith('失败分析 '));
  assert.deepEqual([written.length, analysed.length], [count + 1, 2], '没通过的那一条多写了一次，规格书写明不支持的那一条没有');
  assert.deepEqual(ran.submissions, [count, 1, count - 1], '第二轮发到设备的是返工的那一条，之后三条整份执行一次，没有那条停下的');
  const state = json(join(ran.folder, 'pipeline.json'));
  const rows = Object.fromEntries(state.cases.map((one: any) => [one.autoid, [one.stage, one.prior?.length ?? 0]]));
  assert.deepEqual([rows[ids[1]], rows[ids[2]]], [['excluded', 0], ['ready', 1]], 'the stopped case was never given a rework round, the other was given one');
  const delivery = isAbsolute(String(ran.result.delivery)) ? String(ran.result.delivery) : join(ran.folder, String(ran.result.delivery));
  const summary = json(join(delivery, 'delivery.json'));
  assert.deepEqual([summary.closings.unsupported, summary.cases.find((one: any) => one.autoid === ids[1]).closing, summary.cases.find((one: any) => one.autoid === ids[2]).status], [1, 'unsupported', 'accepted']);
});
