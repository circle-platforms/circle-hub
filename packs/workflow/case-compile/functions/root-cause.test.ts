import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATTRIBUTION } from './generated/vocabulary.ts';
import { caseRecord, deliveryReport, junitXmlReport, readNotes, rootCause, unsuccessfulReport, type CaseNote, type CaseOutcome, type ReportInput } from './delivery.ts';
import CHECKS from '../tables/blocks-format.json' with { type: 'json' };
import { ATTRIBUTION_CAUSE, CLOSED_CAUSE, LACKING_CHECK, lackingCause, readableSentence, RECORDED_CAUSE, stopCause, stopJudged, UNKNOWN_CAUSE } from './root-cause.ts';
import { STOPS, type StopKind } from './stop-words.ts';
import { replyText } from '../tools/assemble-delivery.ts';

const failed = (over: Partial<CaseOutcome> = {}): CaseOutcome => ({ autoid: 'a', status: 'failed', history: [{ ordinal: 1, run: 'r1', job: 'j1', verdict: 'fail' }], ...over });
const note = (over: Partial<CaseNote> = {}): CaseNote => ({ judged: '合成的长说明', remedy: '合成下一步', ...over });
const input = (outcome: CaseOutcome, given?: CaseNote, over: Partial<ReportInput> = {}): ReportInput => ({
  name: 'synthetic', generatedAt: '2026-12-24 13:00', build: null, notes: { cases: given ? { a: given } : {} }, excluded: [], originals: { a: { title: '合成标题', lines: [{ text: '合成步骤', expected: ['合成预期'] }] } },
  assembly: { cases: [outcome], pass: null, unsuccessful: null, totals: { cases: 1, accepted: 0, failed: 1, unsettled: 0, unrun: 0 } }, files: { pass: null, unsuccessful: null }, logs: {}, ...over,
});
const said = (outcome: CaseOutcome, given?: CaseNote, over?: Partial<ReportInput>) => { const { sentence, by } = rootCause(input(outcome, given, over), outcome); return [sentence, by]; };

test('one sentence stands in both reports, the last reply, junit.xml and delivery.json, and nothing of the analysis stands beside it', () => {
  const ROOT = '设备不支持合成协议。', given = note({ judged: '第 3 轮的合成经过', cause: '合成的回答和预期不同', root_cause: ROOT, evidence: '合成设备原话', attribution: 'target_side' });
  const made = input(failed(), given, { logs: { a: { reference: 'src:' + 'd'.repeat(64), job: 'j1', text: '合成设备原话\n'.repeat(400) } } });
  const [report, list, reply] = [deliveryReport(made), unsuccessfulReport(made), replyText('/out', ['delivery_report.md'], made.assembly.cases, made)];
  for (const text of [report, list]) assert.ok(text.includes(`| 编号 | 标题 | 原因 |\n| --- | --- | --- |\n| a | 合成标题 | ${ROOT} |\n`), text);
  assert.ok(reply.includes(`\n- a 合成标题：${ROOT}\n`), reply);
  for (const text of [report, list, reply]) {
    assert.equal(text.split('这些原因没有经过人工确认。').length, 2, 'said once, for the whole table');
    for (const detail of ['第 3 轮', '合成的回答', '合成设备原话', '合成下一步', '合成步骤']) assert.ok(!text.includes(detail), detail);
  }
  assert.ok(junitXmlReport(made).includes(`message="${ROOT}"><![CDATA[${ROOT}\n\n`));
  assert.deepEqual({ ...caseRecord(made, failed()), device_output: undefined }, { root_cause: ROOT, root_cause_by: 'model', author_steps: [{ text: '合成步骤', expected: ['合成预期'] }], device_output: undefined });
  assert.equal((caseRecord(made, failed()).device_output as { end: string }).end.length, 1500);
});

test('the program says what it has recorded itself, whatever a model wrote of the case', () => {
  const unrun: CaseOutcome = { autoid: 'a', status: 'unrun', history: [] }, model = note({ root_cause: '合成的模型说法。', attribution: 'target_side' });
  assert.deepEqual(said({ ...unrun, closing: 'missing_fact', missing: { kind: 'data_gap', plan_run: 'p', requirement: 'r', missing: 'm' } }, model), [RECORDED_CAUSE.lacking, 'program']);
  assert.deepEqual(said({ ...unrun, closing: 'missing_fact', missing: { kind: 'data_gap', request_kind: 'clarification', plan_run: 'p', requirement: 'r', missing: 'm' } }, model), [RECORDED_CAUSE.unclear, 'program']);
  assert.deepEqual(said({ ...unrun, closing: 'authoring_failure', missing: { kind: 'repair_exhausted', plan_run: 'p', requirement: 'r', missing: 'm' } }, model), [RECORDED_CAUSE.unfit, 'program']);
  assert.deepEqual(said(unrun, model, { unsent: [{ run: 'r', job: 'j', plan_run: 'p', sha256: '0'.repeat(64), items: ['a'], missing_facts: [] }] }), [RECORDED_CAUSE.no_environment, 'program']);
  // A workbook that the executor turned down is a fault of the compile itself. The last hand-in of the case counts.
  const unsent = (by_executor?: true) => ({ run: 'r', job: 'j', plan_run: 'p', sha256: '0'.repeat(64), items: ['a'], missing_facts: [], ...(by_executor ? { by_executor } : {}) });
  assert.deepEqual([[unsent(), unsent(true)], [unsent(true), unsent()]].map((list) => rootCause(input(unrun, model, { unsent: list }), unrun)), [{ sentence: RECORDED_CAUSE.turned_down, by: 'program', compile_fault: true }, { sentence: RECORDED_CAUSE.no_environment, by: 'program' }]);
  assert.deepEqual(said({ ...unrun, unwritten: true, claims_by_program: ['root_cause'] }, note({ root_cause: stopCause('no_session') })), [stopCause('no_session'), 'program']);
  assert.deepEqual(said({ ...unrun, unwritten: true }), [RECORDED_CAUSE.unfit, 'program']);
});

test('a fault of the compile itself stands in a class of its own, told apart from the cases that failed and from those that were not executed', () => {
  const fault = (autoid: string): CaseOutcome => ({ autoid, status: 'unrun', history: [], unwritten: true, claims_by_program: ['root_cause'], ended: { by: 'program', compile_fault: true } }), sentence = stopCause('hub_unjudged');
  const over = { originals: { a: { title: '合成甲', lines: [] }, b: { title: '合成乙', lines: [] }, c: { title: '合成丙', lines: [] } }, notes: { cases: { a: note({ root_cause: '设备不支持合成协议。', attribution: 'target_side' }), b: note({ root_cause: sentence }), c: note({ root_cause: stopCause('no_session') }) } } };
  const of = (cases: CaseOutcome[]) => input(failed(), undefined, { ...over, assembly: { cases, pass: null, unsuccessful: null, totals: { cases: cases.length, accepted: 0, failed: 0, unsettled: 0, unrun: 0 } } });
  const made = of([failed(), fault('b'), { ...fault('c'), ended: { by: 'program' } }]), head = '| 编号 | 标题 | 原因 |\n| --- | --- | --- |', lines = replyText('/out', ['delivery_report.md'], made.assembly.cases, made);
  assert.ok(deliveryReport(made).includes(`测试脑图共 3 条测试用例：通过 0 条，没有通过 1 条，没有执行 1 条，因为编译工作流的问题没有做完 1 条。\n\n## 没有通过的用例\n\n${head}\n| a | 合成甲 | 设备不支持合成协议。 |\n\n这些原因没有经过人工确认。\n\n## 没有执行的用例\n\n${head}\n| c | 合成丙 | ${stopCause('no_session')} |\n\n## 编译工作流的问题\n\n${head}\n| b | 合成乙 | ${sentence} |\n\n## 交付的文件\n`), deliveryReport(made));
  assert.ok(unsuccessfulReport(made).endsWith(`\n\n## 编译工作流的问题\n\n${head}\n| b | 合成乙 | ${sentence} |\n`), unsuccessfulReport(made));
  assert.ok(lines.includes(`\n\n没有通过的 1 条：\n- a 合成甲：设备不支持合成协议。\n\n这些原因没有经过人工确认。\n\n没有执行的 1 条：\n- c 合成丙：${stopCause('no_session')}\n\n编译工作流的问题 1 条：\n- b 合成乙：${sentence}\n`), lines);
  assert.deepEqual(made.assembly.cases.map((outcome) => caseRecord(made, outcome).compile_fault), [undefined, true, undefined]);
  assert.equal(junitXmlReport(made).split('<property name="compile_fault" value="true"/>').length, 2);
  const alone = of([fault('b')]);
  assert.deepEqual([deliveryReport(alone).match(/^## .*$/gm), unsuccessfulReport(alone).split('\n')[0]], [['## 编译工作流的问题', '## 交付的文件'], '# 编译工作流的问题 — synthetic']);
});

test('the list of files counts the cases that did not pass by the classes of the result line, whether a workbook holds them or none does', () => {
  const unrun = (autoid: string, over: Partial<CaseOutcome> = {}): CaseOutcome => ({ autoid, status: 'unrun', history: [], ...over }), over = { notes: { cases: { d: note({ root_cause: stopCause('hub_unjudged') }) } } };
  const cases = [failed(), failed({ autoid: 'b' }), unrun('c', { not_executed: [{ ordinal: 1, run: 'r1', job: 'j1', plan_run: 'p1', by: { item: 'b', step: null }, reason: '合成原因', next_action: '合成下一步' }] }), unrun('d', { unwritten: true, ended: { by: 'program', compile_fault: true } })];
  const counts = (line: string) => [...line.matchAll(/(没有通过|没有执行|没有做完)的? (\d+) 条/gu)].map(([, kind, n]) => [kind, Number(n)]);
  const lines = (items: string[], artifacts: string[]) => { const report = deliveryReport(input(failed(), undefined, { ...over, artifacts, assembly: { cases, pass: null, unsuccessful: { items, sources: {} }, totals: { cases: 4, accepted: 0, failed: 2, unsettled: 0, unrun: 2 } } })).split('\n'); return [report[3]!, report.find((line) => line.startsWith('- '))!]; };
  for (const [result, list] of [lines(['a', 'b', 'c', 'd'], ['unsuccessful_cases.xlsx']), lines([], ['delivery.json'])]) assert.deepEqual([counts(result!), counts(list!)], Array(2).fill([['没有通过', 2], ['没有执行', 1], ['没有做完', 1]]), list);
  assert.match(lines(['a', 'b'], ['unsuccessful_cases.xlsx'])[1]!, /：没有通过的用例（没有通过 2 条）。另外 2 条没有放进 Excel（没有执行 1 条，因为编译工作流的问题没有做完 1 条）。$/);
});

test('where the plan that failed has passed as it is in another run, nothing is said against the device or the test case, and a cause that lies in the plan is shown', () => {
  const both = (over: Partial<CaseOutcome> = {}) => failed({ passed_too: { failed: 'rework-1/returns-1', passed: 'returns-1' }, ...over }), varies = [RECORDED_CAUSE.varies, 'program'];
  for (const attribution of ATTRIBUTION) assert.deepEqual(said(both(), note({ root_cause: '合成请求发得太早。', attribution })), attribution === 'producer_error' ? ['合成请求发得太早。', 'model'] : varies, attribution);
  assert.deepEqual([said(both()), said(both({ closing: 'device_defect' }), note({ root_cause: '设备丢弃了合成请求。', attribution: 'target_side' })), said(both({ ended: { by: 'program' } }), note({ root_cause: stopCause('plan_refused') }))], [varies, ['设备丢弃了合成请求。', 'model'], varies], 'a device that fails now and then fails in some of the runs of one plan');
  // What came to no end after that run, and what the user has ruled, is why the case has no result.
  assert.deepEqual(said(both({ ended: { by: 'program', compile_fault: true } }), note({ root_cause: stopCause('audit_unanswered') })), [stopCause('audit_unanswered'), 'program']);
  assert.deepEqual(said(both({ closing: 'ruled_defect' }), note({ root_cause: '设备丢弃了合成请求。', attribution: 'target_side' })), ['设备丢弃了合成请求。', 'model']);
});

test('an analysis that has not settled the cause gives none, and one without the sentence says what its code or its closing says', () => {
  assert.deepEqual(said(failed(), note({ attribution: 'unattributed', root_cause: '也许是设备，也许是环境。' })), [UNKNOWN_CAUSE, 'program']);
  const long = `${'合成的很长的经过，'.repeat(20)}最后没有得到预期的回答。`;
  for (const code of ATTRIBUTION) assert.deepEqual(said(failed(), note({ attribution: code, cause: long })), [ATTRIBUTION_CAUSE[code], code === 'unattributed' ? 'program' : 'model'], code);
  assert.deepEqual(said(failed(), note({ attribution: 'target_side', cause: '设备拒绝了合成命令。后面还有很多经过' })), ['设备拒绝了合成命令。', 'model'], 'the first sentence of an earlier analysis, where it can be read');
  assert.deepEqual(said(failed(), note({ attribution: 'target_side', cause: '第 2 轮的合成断言没有通过。' })), [ATTRIBUTION_CAUSE.target_side, 'model'], 'an earlier analysis wrote for the next plan');
  assert.deepEqual(['第 2 轮的合成断言没有通过。', '设备拒绝了合成命令。'].map((cause) => said(failed({ closing: 'ruled_defect', ruling: { words: ['合成的决定'] } }), note({ attribution: 'target_side', cause }))), [[CLOSED_CAUSE.device_defect, 'program'], ['设备拒绝了合成命令。', 'model']], 'and so it did of a case whose failure the user has ruled a defect');
  assert.deepEqual(said(failed({ closing: 'unsupported' }), note({ cause: long })), [CLOSED_CAUSE.unsupported, 'model']);
  assert.deepEqual([said(failed()), said(failed(), note({ absent: true }))], [[UNKNOWN_CAUSE, 'program'], [UNKNOWN_CAUSE, 'program']]);
});

test('a sentence is one sentence on one line, and a table cell holds it whatever signs are in it', () => {
  assert.deepEqual(['设备不支持合成协议', ' 设备不支持\n合成协议。\n第二句。', '设备回答“没有这条命令。请检查”后就结束', '', undefined, '字'.repeat(81)].map(readableSentence), ['设备不支持合成协议。', '设备不支持 合成协议。', '设备回答“没有这条命令。请检查”后就结束。', undefined, undefined, undefined]);
  // The number of a record says nothing to people, whole or cut to the twelve characters that a model may cite.
  assert.deepEqual([64, 12].flatMap((n) => [`手册 tree:${'a'.repeat(n)}/manual/部件@${'b'.repeat(n)} 写明上限为 16`, `见 src:${'c'.repeat(n)}，两处不一致`]).map(readableSentence), Array(2).fill(['手册 （对应记录见机器资料） 写明上限为 16。', '见 （对应记录见机器资料），两处不一致。']).flat());
  // What people wrote directly behind a reference is theirs, and two references side by side are two.
  const short = `tree:${'a'.repeat(12)}/manual/合成，甲@${'b'.repeat(12)}`;
  assert.deepEqual([`手册（${short}）写明只支持三种算法，用例要求四种`, `“${short}”没有写上限`, `${short}、${short}都没有写`, `见 tree:${'a'.repeat(12)}/manual/合成，没有写`].map(readableSentence),
    ['手册（（对应记录见机器资料））写明只支持三种算法，用例要求四种。', '“（对应记录见机器资料）”没有写上限。', '（对应记录见机器资料）、（对应记录见机器资料）都没有写。', '见 （对应记录见机器资料），没有写。']);
  const made = input(failed(), note({ root_cause: '设备把 a|b 当成一个名字。', attribution: 'target_side' }), { originals: { a: { title: '名字 <x>|y', lines: [] } } });
  assert.ok(unsuccessfulReport(made).includes('| a | 名字 \\<x>\\|y | 设备把 a\\|b 当成一个名字。 |'), unsuccessfulReport(made));
  assert.equal(readNotes({ cases: { a: { judged: 'j', remedy: 'r', root_cause: '第一行\n第二行' } } }, ['a']).cases.a!.root_cause, '第一行 第二行');
});

test('a writer that leaves a case out says why itself, where that can be read at a glance and has no word of the workings of the compile, and then the sentence is a model\'s', () => {
  const ways: Array<[StopKind, string?]> = [['writer_skipped', '测试环境里没有第二台设备'], ['writer_skipped', '合成的经过，'.repeat(20)], ['writer_skipped', '脚本里的断言读不到这个数'], ['writer_skipped'], ['plan_missing', '合成：工具的原话']];
  assert.deepEqual(ways.map(([kind, said]) => [stopCause(kind, said), stopJudged(kind, said)]), [['测试环境里没有第二台设备。', true], ...Array(4).fill(['没有写出自动化用例。', false])]);
  assert.deepEqual((Object.keys(STOPS) as StopKind[]).filter((kind) => stopJudged(kind)).sort(), ['audit_refused', 'check_lacking']);
});

test('a case that needs a check the executor does not have says which, by the kind of the check, and a kind without a sentence of its own has the general one', () => {
  assert.deepEqual(CHECKS.relations.map((kind) => stopCause('check_lacking', lackingCause(kind))), Array(2).fill('执行器还不能比较前后两次读数。'));
  assert.deepEqual([lackingCause('equals'), lackingCause(undefined), stopCause('check_lacking')], Array(3).fill('执行器还没有这条用例需要的检查。'));
  // What the writer said itself stands in its place, where people can read it: one had named a check that the executor lacks, and had written that the environment has no free address.
  const own = '没有可以给虚拟服务用的空闲地址。命令 a 收到 b', unread = '编写自动化用例的模型说这一条写不成。', workings = '计划里第 3 轮的断言写不成';
  assert.deepEqual([stopCause('check_lacking', lackingCause('same'), own), stopCause('plan_missing', 'x', own), stopCause('plan_missing', 'x', workings), stopCause('audit_refused', undefined, own)], ['没有可以给虚拟服务用的空闲地址。', '没有可以给虚拟服务用的空闲地址。', unread, stopCause('audit_refused')]);
  assert.deepEqual([stopCause('check_lacking', workings, workings, 'same'), stopCause('check_lacking', workings, workings)], ['执行器还不能比较前后两次读数。', '执行器还没有这条用例需要的检查。'], 'where nobody can read what he said, the report still says which check is lacking');
  assert.deepEqual([stopJudged('plan_missing', 'x', own), stopJudged('plan_missing', 'x'), stopJudged('plan_refused', 'x', own)], [true, false, false]);
});

test('no sentence of the program holds a word of the inner workings, a count or a step', () => {
  const all = [...Object.values(LACKING_CHECK), ...Object.values(RECORDED_CAUSE), ...Object.values(CLOSED_CAUSE), ...Object.values(ATTRIBUTION_CAUSE), UNKNOWN_CAUSE, ...(Object.keys(STOPS) as StopKind[]).map((kind) => stopCause(kind)), stopCause(undefined)];
  for (const sentence of all) {
    assert.match(sentence, /^[^。]{6,30}。$/u, sentence);
    assert.doesNotMatch(sentence, /[0-9]|裁定|返工|收尾|轮次|检查点|断言|判定行|具名|出口|材料|重评|基线|Hub/u, sentence);
  }
});
