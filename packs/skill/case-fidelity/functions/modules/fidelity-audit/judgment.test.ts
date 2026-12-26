import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fidelityJudgmentProblems, problemsForModel, type FidelityBrief } from './index.ts';

// What the judgment of an audit is held against. The auditor reads the refusals of its own check in English; the people who read the Hub keep the Chinese words.
const brief = { author_steps: [{ n: 'a1', text: 'x' }, { n: 'a2', text: 'y' }], blocks: [{ index: 1 }, { index: 2 }] } as unknown as FidelityBrief;
const row = (over: Record<string, unknown> = {}) => ({ n: 'a1', verdict: 'preserved', step_indices: [1], rationale: 'r', ...over }), second = row({ n: 'a2', step_indices: [2] });
const judged = (over: Record<string, unknown> = {}, steps: unknown = [row(), second]) => ({ disclosure: '合成说明', steps, ...over });
const META = { status: 'unconfirmed', decided_by: 'model', model_version: 'v' }, CHOICE = { ...META, task: 'match', choice: 'c', confidence: null };
const meta = (over: Record<string, unknown>) => judged({ model_disclosure: { ...META, ...over } }), choice = (over: Record<string, unknown>) => judged({}, [row({ model_judgment: { ...CHOICE, ...over } }), second]);

test('each refusal of a verdict file has an English text beside the Chinese one, which stays as it was', () => {
  // The verdict file, the place, the Chinese words, and a word the English text must have.
  const cases: Array<[unknown, string, string, string]> = [
    ['x', '/', '判断文件只写 steps、disclosure（及可选 model_disclosure）；brief_sha256 由并入步骤写入，不由独立判断填写', 'brief_sha256'],
    [judged({ disclosure: '' }), '/disclosure', 'disclosure 是给用户看的一段中文说明，1 到 8192 字', 'in Chinese for the user'],
    [meta({ extra: 1 }), '/model_disclosure', 'model_disclosure 仅允许 status、decided_by、model_version、request_sha256、prompt_version、review_required_steps', 'review_required_steps'],
    [choice({ extra: 1 }), '/steps/0/model_judgment', 'model_judgment 字段超出约定集合', 'no fields but status'],
    [meta({ status: 'x' }), '/model_disclosure/status', 'model_disclosure.status 须为 unconfirmed 或 未确认', '"unconfirmed"'],
    [meta({ decided_by: 'x' }), '/model_disclosure/decided_by', 'model_disclosure.decided_by 须为 model 或 模型', '"model"'],
    [meta({ model_version: '' }), '/model_disclosure/model_version', 'model_disclosure.model_version 须为非空版本串（<=128 字）', '1 to 128'],
    [meta({ request_sha256: 'x' }), '/model_disclosure/request_sha256', 'model_disclosure.request_sha256 须为 64 字符摘要', '64 characters'],
    [meta({ prompt_version: '' }), '/model_disclosure/prompt_version', 'model_disclosure.prompt_version 须为非空字符串（<=128 字）', '1 to 128'],
    [meta({ review_required_steps: 'x' }), '/model_disclosure/review_required_steps', 'model_disclosure.review_required_steps 须为步骤号字符串数组', 'a list of ids'],
    [choice({ task: 'x' }), '/steps/0/model_judgment/task', 'model_judgment.task 只能是 match、choice、sequence', 'match, choice or sequence'],
    [choice({ choice: '' }), '/steps/0/model_judgment/choice', 'model_judgment.choice 须为非空字符串', '1 to 128'],
    [choice({ confidence: 2 }), '/steps/0/model_judgment/confidence', 'model_judgment.confidence 须为 0..1 有限小数或 null', '0 to 1, or null'],
    [choice({ gate: 'x' }), '/steps/0/model_judgment/gate', 'model_judgment.gate 只允许 action 和可选 reason', 'action'],
    [choice({ gate: { action: 'x' } }), '/steps/0/model_judgment/gate/action', 'model_judgment.gate.action 只能是 pass、review、reject', 'pass, review or reject'],
    [choice({ gate: { action: 'pass', reason: 1 } }), '/steps/0/model_judgment/gate/reason', 'model_judgment.gate.reason 长度不能超过 512', 'at most 512'],
    [judged({}, []), '/steps', 'steps 是 1 到 256 行判断，每条测试步骤一行', '1 to 256 rows'],
    [judged({}, [{ n: 'a1' }]), '/steps/0', '每行须写 n、verdict、step_indices、rationale（可选 model_judgment）', 'n, verdict, step_indices and rationale'],
    [judged({}, [row({ n: 'a9' })]), '/steps/0/n', 'n 抄简报 author_steps 里的测试步骤号（a1、a2）', ': a1, a2'],
    [judged({}, [row(), row()]), '/steps/1/n', '测试步骤 a1 判了两次；每条只判一次', 'a1 is judged twice'],
    [judged({}, [row({ verdict: 'x' })]), '/steps/0/verdict', 'verdict 只能是 preserved、changed、unrealized', 'preserved, changed, unrealized'],
    [judged({}, [row({ step_indices: [9] })]), '/steps/0/step_indices', '只写简报 blocks 里的 index', 'index has in blocks'],
    [judged({}, [row({ rationale: '' })]), '/steps/0/rationale', 'rationale 写判断依据，只依据简报里的原文和自动化用例的步骤，1 到 4096 字', '1 to 4096'],
    [judged({}, [row()]), '/steps', '测试步骤 a2 没有判断；每条测试步骤恰好一行', 'test steps a2'],
    [judged({}, [row({ verdict: 'changed', rationale: '设备把数值显示错，块 b1 照样通过' }), second]), '/steps/0', '审核没有放行测试步骤 a1：设备把数值显示错，块 b1 照样通过', 'for the test step a1 the audit found a wrong device that the plan would still pass: "设备把数值显示错，块 b1 照样通过"'],
    [judged({}, [row(), { ...second, verdict: 'changed', model_judgment: CHOICE }]), '/steps/1', '审核没有放行测试步骤 a2：r', 'the audit did not release the test step a2: "r"'],
    [judged({}, [row({ verdict: 'unrealized', step_indices: [] }), second]), '/steps/0', '自动化用例里没有步骤实现测试步骤 a1：补上实现它的步骤，或报告它实现不了的原因。审计理由：r', 'carries out the test step a1'],
    [judged({}, [row({ step_indices: [] }), second]), '/steps/0/step_indices', '审计判测试步骤 a1 保留了，却没有指出自动化用例里哪几步实现它；判保留的每条步骤都要写 step_indices', 'needs step_indices'],
  ];
  for (const [verdict, pointer, chinese, english] of cases) {
    const { problems } = fidelityJudgmentProblems(brief, verdict), [found] = problems, [told] = problemsForModel(problems);
    assert.deepEqual([problems.length, found!.pointer, found!.message], [1, pointer, chinese]);
    assert.doesNotMatch(told!.message.replace(/"[^"]*"/g, '""'), /[\u3000-\u9fff\uff00-\uffef]/, told!.message); assert.ok(told!.message.includes(english), `${english} in ${told!.message}`);
    assert.deepEqual([told!.code, told!.pointer, 'english' in told!], [found!.code, pointer, false]);
  }
  assert.deepEqual(fidelityJudgmentProblems(brief, judged()).problems, []);
  assert.deepEqual(problemsForModel([{ code: 'fidelity_stale', pointer: '/x', message: '只有中文' }]), [{ code: 'fidelity_stale', pointer: '/x', message: '只有中文' }], 'a problem without an English text keeps its words');
});

test('of a step that is sent back the English text has the whole reason, and what holds for every such step stands beside it, in the same words each time', () => {
  // An auditor says first what holds, and what does not at the end.
  const rationale = `${'r'.repeat(4000)} and this does not hold`, sent = (verdict: string, step_indices: number[]) => judged({}, [row({ verdict, step_indices, rationale }), { ...second, verdict, step_indices, rationale }]);
  // A counterexample is told to the writer as it is, and nothing beside it.
  for (const [verdict, step_indices, advised] of [['changed', [1], 0], ['unrealized', [], 1]] as const) {
    const { problems } = fidelityJudgmentProblems(brief, sent(verdict, [...step_indices]));
    for (const problem of problems) assert.ok(problem.english!.endsWith(JSON.stringify(rationale)), verdict);
    assert.deepEqual(problems.map((problem) => problem.advice), [problems[0]!.advice, problems[0]!.advice], verdict); assert.equal(problems[0]!.advice?.length ?? 0, advised, verdict);
    // A tool that prints each problem by itself says all of it there.
    for (const [n, told] of problemsForModel(problems).entries()) { assert.equal('advice' in told, false); for (const said of problems[n]!.advice ?? []) assert.ok(told.message.includes(said), said); }
  }
});
