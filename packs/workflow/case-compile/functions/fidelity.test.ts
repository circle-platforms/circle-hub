import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adviceHeads, adviceIn, auditHolds, earlierBriefDigest, isJudged, fidelityBrief, fidelityScope, fidelityState, fidelityProblems, fidelityJudgmentProblems, embedFidelity, literalLengths, placedAddresses, servicesReached, type FidelityBrief } from './fidelity.ts';
import { serviceFacts } from './bed.ts';
import { planSubject } from './subject.ts';
import { checkScenarioFidelity } from './checks.ts';
import { goodData, subjectOf } from './test-support.ts';
import { executionCriteria, type Certification } from './runner-version.ts';

const RECORD = {
  schema: 'recompose-record@2',
  test_case_identifier: { id: 'doc-1:c-1' },
  test_objective: { text: '合成意图：组件经 TCP 查询解析', verbatim: true },
  traceability: {
    source_atoms: [
      { id: 'a1', kind: 'intent', text: '合成意图：组件经 TCP 查询解析' },
      { id: 'a2', kind: 'action', text: '配置组件健康检查间隔 60' },
      { id: 'a3', kind: 'action', text: '客户端用 TCP 查询组件' },
      { id: 'a4', kind: 'expectation', text: '健康检查间隔设置成功' },
    ],
  },
  preconditions: [],
  test_inputs: {
    actions: [
      { atom_id: 'a2', text: '配置组件健康检查间隔 60', adaptation: { action: 'parameter_change', adapted_text: '配置组件健康检查间隔 60（本环境组件）', commands: ['widget health interval 60'], equivalence_reason: '合成依据：换成本环境的组件' }, parameter_bindings: [] },
      { atom_id: 'a3', text: '客户端用 TCP 查询组件', parameter_bindings: [] },
    ],
  },
  expected_results: { statement: { text: '健康检查间隔设置成功', verbatim: true }, method: null, slots: [{ slot_id: 'e1', atom_id: 'a4' }] },
  open_issues: [],
};
const plan = () => { const data = goodData() as unknown as Record<string, unknown>; (data.steps as Array<Record<string, unknown>>)[0].description = '模型自己的说明'; return data; };
const verdict = (brief: FidelityBrief, rows: Array<[string, string, number[]]>) => ({ brief_sha256: brief.brief_sha256, steps: rows.map(([n, v, i]) => ({ n, verdict: v, step_indices: i, rationale: `合成理由 ${n}` })), disclosure: '合成说明：逐条核对了作者步骤。' });

test('the brief lists every authored action beside the plan steps, without the model’s own descriptions, and is stable', () => {
  const brief = fidelityBrief('doc-1:c-1', RECORD, plan())!;
  assert.deepEqual(brief.author_steps.map((s) => s.n), ['a2', 'a3']);
  // Terse words of an author are read in two ways without the reading of the recomposition. It stands beside them under its own name, and the brief says what it is only where it is there.
  assert.deepEqual(brief.author_steps, [{ n: 'a2', text: '配置组件健康检查间隔 60', read_as: '配置组件健康检查间隔 60（本环境组件）', why: '合成依据：换成本环境的组件' }, { n: 'a3', text: '客户端用 TCP 查询组件' }]);
  const plain = fidelityBrief('doc-1:c-1', { ...RECORD, test_inputs: { actions: RECORD.test_inputs.actions.map(({ atom_id, text }) => ({ atom_id, text })) } }, plan())!;
  assert.deepEqual([brief, plain].map((one) => one.question.some((said) => said.startsWith('read_as and why'))), [true, false]);
  assert.deepEqual(fidelityState('doc-1:c-1', RECORD, plan())!.author_steps[0], { n: 'a2', text: '配置组件健康检查间隔 60（本环境组件）', author_text: '配置组件健康检查间隔 60', adapted_commands: ['widget health interval 60'], basis: '合成依据：换成本环境的组件' });
  assert.deepEqual(brief.expectations, [{ expectation_id: 'a4', text: '健康检查间隔设置成功' }]);
  assert.deepEqual(brief.blocks[0], { index: 1, host: 'widget-seat', method: 'configure', commands: ['widget health interval 60'], asserts: [{ op: 'found', text: '健康检查间隔设置成功' }] });
  assert.ok(!JSON.stringify(brief).includes('模型自己的说明'), 'a description is a claim, not evidence');
  assert.equal(fidelityBrief('doc-1:c-1', RECORD, plan())!.brief_sha256, brief.brief_sha256);
  const changed = plan(); (changed.steps as Array<Record<string, unknown>>)[1].args = ['echo 192.0.2.91'];
  assert.notEqual(fidelityBrief('doc-1:c-1', RECORD, changed)!.brief_sha256, brief.brief_sha256, 'a changed plan has another brief');
  assert.equal(fidelityBrief('doc-1:c-1', { ...RECORD, test_inputs: { actions: [] }, traceability: { source_atoms: RECORD.traceability.source_atoms.filter((a) => a.kind !== 'action') } }, plan()), null, 'nothing to audit');
});

// On 2026-12-23 three of 25 right plans were sent back: they bound the expectation to a check registered with the runner, and the brief said nothing of it.
test('a check registered with the runner stands among the assertions of the block whose call it reads, with the expectation it is bound to', () => {
  const rule = { id: 'http-small@1', minimum: '20260101-1', resource: 'small', equals: { request_complete: true, sha256: 'a'.repeat(64), bytes: 52 }, ranges: { final_http_status: { minimum: 200, maximum: 299, valid_minimum: 100, valid_maximum: 599 }, exit_code: { minimum: 0, maximum: 0, valid_minimum: 0, valid_maximum: 255 } }, reject_when: { timed_out: true, interrupted: true } };
  const method = (object: string, name: string) => ({ object, method: name, minimum: '20260101-1', parameters: {}, contexts: {}, observations: [rule] });
  const criteria = executionCriteria({ certification: { methods: [method('widget-seat', 'configure'), method('widget-seat', 'read')] } as unknown as Certification });
  const takes = 'it passes only when bytes is 52, request_complete is true, sha256 is aaaaaaaaaaaa..., exit_code is 0, final_http_status is 200 to 299, and not when interrupted is true or timed_out is true';
  assert.deepEqual(criteria, [{ id: 'http-small@1', calls: ['widget-seat.configure', 'widget-seat.read'], takes }]);

  const cited = 'src:' + 'b'.repeat(64) + '/n/4', record = { ...RECORD, traceability: { source_atoms: RECORD.traceability.source_atoms.map((atom) => (atom.id === 'a4' ? { ...atom, quote_ref: cited } : atom)) } };
  const bound = { ...plan(), expects: [], execution_requirements: [{ after: 1, expectation: cited, criterion: 'http-small@1' }] }, text = `http-small@1, a check of the runner on the result of this call: ${takes}`;
  const brief = fidelityBrief('doc-1:c-1', record, bound, { execution_criteria: criteria })!;
  assert.deepEqual(brief.blocks[0].asserts, [{ op: 'registered', text }]);
  assert.deepEqual(fidelityState('doc-1:c-1', record, bound, { execution_criteria: criteria })!.blocks[0].asserts, [text], 'and the checks of the program have it too');
  // Where the case has more than one expected result, the check says which it is for: all the sentences of the cell that the plan binds.
  const several = { ...record, traceability: { source_atoms: [...record.traceability.source_atoms, { id: 'a5', kind: 'expectation', text: '合成的第二句', quote_ref: cited }, { id: 'a6', kind: 'expectation', text: '合成的另一格', quote_ref: cited + '6' }] } };
  assert.deepEqual(fidelityBrief('doc-1:c-1', several, bound, { execution_criteria: criteria })!.blocks[0].asserts, [{ op: 'registered', text, for: ['a4', 'a5'] }]);
  // the run carries the checks to the member's side, and the brief is the one the Hub makes from the profile
  const run = { groups: [{ kind: 'case-compile', execution_criteria: criteria }] };
  assert.equal(fidelityBrief('doc-1:c-1', record, bound, fidelityScope({}, run))!.brief_sha256, brief.brief_sha256);
  // a comparison of two captures is no step of the plan, and a plan without a bound check keeps its brief
  const block = (id: string, more: Record<string, unknown>) => ({ id, call: { object: 'widget-seat', method: 'read', args: ['show ' + id], keywords: {} }, ...more });
  const blocks = { ...bound, steps: [], blocks: [block('one', { kind: 'CAPTURE' }), { id: 'same', kind: 'CAPTURE_COMPARE' }, block('two', { kind: 'STEP', output: 'two' })], execution_requirements: [{ after: 2, expectation: cited, criterion: 'http-small@1' }] };
  assert.deepEqual(fidelityBrief('doc-1:c-1', record, blocks, { execution_criteria: criteria })!.blocks.map((one) => one.asserts?.filter((row) => row.op === 'registered').length), [undefined, 0, 1]);
  assert.equal(fidelityBrief('doc-1:c-1', RECORD, plan(), { execution_criteria: criteria })!.brief_sha256, fidelityBrief('doc-1:c-1', RECORD, plan())!.brief_sha256);
});

test('a verdict answers this brief, decides every action once from the closed set and cites steps of the plan', () => {
  const brief = fidelityBrief('doc-1:c-1', RECORD, plan())!;
  assert.deepEqual(fidelityProblems(brief, verdict(brief, [['a2', 'preserved', [1]], ['a3', 'preserved', [2]]])).problems, []);
  const code = (value: unknown) => fidelityProblems(brief, value).problems.map((p) => p.code);
  assert.deepEqual(code(undefined), ['fidelity_missing']);
  assert.deepEqual(code({ ...verdict(brief, [['a2', 'preserved', [1]], ['a3', 'preserved', [2]]]), brief_sha256: '0'.repeat(64) }), ['fidelity_stale']);
  assert.deepEqual(code({ ...verdict(brief, [['a2', 'preserved', [1]], ['a3', 'preserved', [2]]]), extra: 1 }), ['fidelity_shape']);
  assert.deepEqual(code(verdict(brief, [['a2', 'preserved', [1]]])), ['fidelity_shape'], 'an action left undecided');
  assert.deepEqual(code(verdict(brief, [['a2', 'preserved', [1]], ['a2', 'preserved', [1]], ['a3', 'preserved', [2]]])), ['fidelity_shape'], 'decided twice');
  assert.deepEqual(code(verdict(brief, [['a2', 'preserved', [1]], ['a9', 'preserved', [2]]])), ['fidelity_shape'], 'not an authored action');
  assert.deepEqual(code(verdict(brief, [['a2', 'kept', [1]], ['a3', 'preserved', [2]]])), ['fidelity_shape'], 'outside the closed set');
  assert.deepEqual(code(verdict(brief, [['a2', 'preserved', [9]], ['a3', 'preserved', [2]]])), ['fidelity_shape'], 'a step the plan does not have');
});

test('the test steps that an audit found something at are read out of what it wrote, and no step that it only speaks of', () => {
  const told = adviceIn({ fidelity: { steps: [{ n: 'a2', verdict: 'preserved', rationale: 'ok' }, { n: 'a3', verdict: 'changed', rationale: '设备不回应也通过；测试步骤 1：没有问题；测试步骤 3：没有问题' }, { n: 'a5', verdict: 'unrealized', rationale: '没有做' }] } })!;
  assert.deepEqual(adviceHeads(told), ['测试步骤 2（设备做错了，自动化用例也会通过）', '测试步骤 3（自动化用例里没有对应的步骤）'], told);
  // A judgment service gives no kind, and each step that it found something at is named all the same.
  const row = (n: string, verdict: string) => ({ n, verdict, model_judgment: {}, rationale: '合成理由；测试步骤 1：没有问题' });
  assert.deepEqual(adviceHeads(adviceIn({ fidelity: { steps: [row('a2', 'changed'), row('a3', 'preserved'), row('a5', 'changed'), row('a6', 'unrealized'), row('a7', 'changed')] } })!), ['测试步骤 1', '测试步骤 3', '测试步骤 4（自动化用例里没有对应的步骤）', '测试步骤 5']);
});

test('changed and unrealized actions and a preserved one that cites no step go back to authoring', () => {
  const brief = fidelityBrief('doc-1:c-1', RECORD, plan())!;
  const judged = fidelityProblems(brief, verdict(brief, [['a2', 'changed', [1]], ['a3', 'unrealized', []]]));
  assert.deepEqual(judged.problems.map((p) => [p.code, p.pointer]), [['scenario_changed', '/data/fidelity/steps/0'], ['author_step_unrealized', '/data/fidelity/steps/1']]);
  assert.equal(judged.problems[0].message, '审核没有放行测试步骤 a2：合成理由 a2', 'the reason of the auditor and nothing beside it');
  assert.deepEqual(fidelityProblems(brief, verdict(brief, [['a2', 'preserved', []], ['a3', 'preserved', [2]]])).problems.map((p) => p.code), ['author_step_unbound']);
});

test('the check recomputes the brief from the frozen record and the submitted plan; a case without authored actions has nothing to audit', () => {
  const data = plan(); const input = subjectOf(data) as unknown as { subject: Record<string, unknown> };
  input.subject.recomposition = { record: RECORD };
  assert.deepEqual(checkScenarioFidelity(input).map((o) => o.code), ['case-compile.fidelity_missing']);
  const brief = fidelityBrief('doc-1:c-1', RECORD, data)!;
  // What an audit found is recorded and refuses nothing, in whatever number (the owner, 2026-12-25). A judgment that does not say where a step is carried out is none.
  for (const found of [[['a3', 'changed', [2]]], [['a3', 'unrealized', []]]] as Array<Parameters<typeof verdict>[1]>) {
    data.fidelity = verdict(brief, [['a2', 'preserved', [1]], ...found]);
    const [said, ...more] = checkScenarioFidelity(input), row = (data.fidelity as { steps: Array<{ n: string; verdict: string; rationale: string }> }).steps[1]!;
    assert.deepEqual([said!.verdict, more.length, (said as unknown as { data: { audit_advice: unknown } }).data.audit_advice], ['pass', 0, [{ n: 'a3', verdict: row.verdict, rationale: row.rationale }]]);
    assert.match(said!.statement, /^测试步骤 2 条原句由审核逐条判断，对其中 1 条提了意见（测试步骤 2）；审核只提意见，不拒绝自动化用例；/);
    assert.deepEqual([isJudged(brief, data.fidelity), auditHolds(brief, data.fidelity), adviceIn(data)], [true, false, `测试步骤 2${row.verdict === 'unrealized' ? '（自动化用例里没有对应的步骤）' : '（设备做错了，自动化用例也会通过）'}：${row.rationale}`]);
  }
  data.fidelity = verdict(brief, [['a2', 'preserved', []], ['a3', 'changed', [2]]]);
  assert.deepEqual([checkScenarioFidelity(input).map((o) => o.code), isJudged(brief, data.fidelity)], [['case-compile.author_step_unbound'], false]);
  data.fidelity = verdict(brief, [['a2', 'preserved', [1]], ['a3', 'preserved', [2]]]);
  const kept = checkScenarioFidelity(input);
  assert.equal(kept[0].verdict, 'pass');
  assert.match(kept[0].statement, /测试步骤 2 条原句逐条判为保留/);
  (data.steps as Array<Record<string, unknown>>)[1].args = ['echo 192.0.2.91'];
  assert.deepEqual(checkScenarioFidelity(input).map((o) => o.code), ['case-compile.fidelity_stale'], 'the plan changed after the audit');
  const none = subjectOf(goodData()); assert.equal(checkScenarioFidelity(none)[0].verdict, 'pass', 'no recomposition record');
});

test('a judgment recorded under an earlier text of the audit still answers the same plan on the Hub, and no other', () => {
  const data = plan(), input = subjectOf(data) as unknown as { subject: Record<string, unknown> };
  input.subject.recomposition = { record: RECORD };
  for (const form of ['@2', '1.3.0', '1.4.0', '1.5.0', '1.6.0', '1.7.0'] as const) {
    (data.steps as Array<Record<string, unknown>>)[1].args = ['echo 192.0.2.90'];
    delete data.fidelity;
    data.fidelity = { ...verdict(fidelityBrief('doc-1:c-1', RECORD, data)!, [['a2', 'preserved', [1]], ['a3', 'preserved', [2]]]), brief_sha256: earlierBriefDigest(form, 'doc-1:c-1', RECORD, data) };
    assert.equal(checkScenarioFidelity(input)[0].verdict, 'pass', form);
    (data.steps as Array<Record<string, unknown>>)[1].args = ['echo 192.0.2.91'];
    assert.deepEqual(checkScenarioFidelity(input).map((o) => o.code), ['case-compile.fidelity_stale'], `${form} of another plan`);
  }
});

test('the frozen path applies to a late recomposition and a verdict for another scope goes stale', () => {
  const data = plan(), input = subjectOf(data) as unknown as { subject: Record<string, unknown> };
  const path = ['文档', '上级的范围 A', '同名子项'], fields = { path };
  const projected = planSubject({ item: { id: 'doc-1:c-1', fields, late: { recomposition: { record: RECORD } } } });
  Object.assign(input.subject, { path: projected.path, recomposition: projected.recomposition });
  const brief = fidelityBrief('doc-1:c-1', RECORD, data, { path })!;
  assert.deepEqual(brief.path, path);
  data.fidelity = verdict(brief, [['a2', 'preserved', [1]], ['a3', 'preserved', [2]]]);
  assert.equal(checkScenarioFidelity(input)[0].verdict, 'pass');
  input.subject.execution_context = { segment: 'east', identity: 'reader' };
  assert.deepEqual(checkScenarioFidelity(input).map(row => row.code), ['case-compile.fidelity_stale']);
  delete input.subject.execution_context;
  input.subject.path = [path[0], '上级的范围 B', path[2]];
  assert.deepEqual(checkScenarioFidelity(input).map(row => row.code), ['case-compile.fidelity_stale']);
});

test('what the author wrote for the branch of a case stands in its brief with one more sentence of the question, and a case without it has the brief it had', () => {
  const data = plan(), input = subjectOf(data) as unknown as { subject: Record<string, unknown> }, fields = { path: ['文档', '模块', '用例'], branch_notes: [{ text: '新建两侧协议相同的服务\n第二行', reference: `src:${'a'.repeat(64)}/kityminder@1/n/p`, node_id: 'p', depth: 1 }] };
  const projected = planSubject({ item: { id: 'doc-1:c-1', fields, late: { recomposition: { record: RECORD } } } }), { branch_notes: _notes, ...before } = fields;
  Object.assign(input.subject, { path: projected.path, branch_notes: projected.branch_notes, recomposition: projected.recomposition });
  const scope = fidelityScope(fields), brief = fidelityBrief('doc-1:c-1', RECORD, data, scope)!, without = fidelityBrief('doc-1:c-1', RECORD, data, fidelityScope(before))!;
  const { branch_notes, question, brief_sha256: _one, ...rest } = brief, { question: asked, brief_sha256: _other, ...same } = without;
  assert.deepEqual([branch_notes, question.slice(0, -1), rest], [[{ below: '模块', text: '新建两侧协议相同的服务\n第二行' }], asked, same]);
  assert.match(question.at(-1)!, /^branch_notes is what the author wrote once for every case below/);
  assert.ok(!Object.hasOwn(without, 'branch_notes'));
  const codes = (sha: string) => { data.fidelity = { ...verdict(brief, [['a2', 'preserved', [1]], ['a3', 'preserved', [2]]]), brief_sha256: sha }; return checkScenarioFidelity(input).map((row) => row.code ?? row.verdict); };
  assert.deepEqual([codes(brief.brief_sha256), codes(without.brief_sha256)], [['pass'], ['case-compile.fidelity_stale']]);
  // An audit that an earlier release made of this plan was asked without the note. It stays an audit of the same plan.
  assert.deepEqual(codes(earlierBriefDigest('1.4.0', 'doc-1:c-1', RECORD, data, scope)!), ['pass']);
});

// With "HTTP/1 is enough" of the recomposer in it a brief would tell the auditor that the plan is right.
test('an auditor is told what the sources say of a line of a note and which step says otherwise, and never what the recomposer makes of it; the Hub makes the same brief of the record', () => {
  const data = plan(), fields = { path: ['文档', '模块', '用例'], branch_notes: [{ text: '新建两侧协议相同的服务\n第二行', reference: `src:${'a'.repeat(64)}/kityminder@1/n/p`, node_id: 'p', depth: 1 }] }, scope = fidelityScope(fields);
  const at = (path: string) => `tree:${'b'.repeat(64)}/${path}@${'d'.repeat(64)}`, MANUAL = at('manual/widgets/部件（W）/协议%2F2支持'), PLACE = 'manual, 部件（W） > 协议/2支持';
  const own = '重组模型自己的结论：另一侧用旧协议就够', quote = '合成手册：不设置时另一侧使用旧协议。', row = { line: '新建两侧协议相同的服务', summary: own, quote, source_refs: [MANUAL] };
  const of = (branch_conditions?: unknown[]) => fidelityBrief('doc-1:c-1', { ...RECORD, ...(branch_conditions ? { branch_conditions } : {}) }, data, scope)!, brief = of([row, { ...row, summary: '合成' }, { line: '第二行', summary: own, replaced_by: 'a3' }, { line: '第二行', summary: own, replaced_by: 'a2' }]);
  assert.deepEqual(brief.branch_notes![0]!.lines, [{ line: '新建两侧协议相同的服务', sources_say: [`${PLACE}: “${quote}”`] }, { line: '第二行', otherwise: 'The recomposition judges that a3 and a2 say otherwise' }]);
  // A sentence comes alone to whoever audits, and many say only “this function”: the place in words stands before it, each once.
  const placed = (...source_refs: string[]) => of([{ ...row, source_refs }]).branch_notes![0]!.lines![0]!.sources_say![0]!.replace(`: “${quote}”`, '');
  assert.deepEqual([placed(MANUAL, MANUAL.replace(/d{64}$/, 'e'.repeat(64))), placed(at('manual/widgets')), placed(at('commands/widget/protocol/on'), MANUAL), placed(`src:${'c'.repeat(64)}`), placed(at('manual/a/100%'))],
    [PLACE, 'manual, widgets', `command widget protocol on; or ${PLACE}`, 'a specification', 'manual, a > 100%']);
  assert.ok(!JSON.stringify([brief, fidelityState('doc-1:c-1', { ...RECORD, branch_conditions: [row] }, data, scope)]).includes('自己的结论'));
  assert.deepEqual([of([{ line: row.line, summary: own }, { line: '第二行', summary: own }]).brief_sha256, Object.hasOwn(of().branch_notes![0]!, 'lines')], [of().brief_sha256, false], 'a record that quotes nothing gives the brief of a record without the list');
  // His own words are no source on his line. A quote that may stand in the manual as well is told.
  const map = `src:${'a'.repeat(64)}`, quoting = (...source_refs: string[]) => fidelityBrief('doc-1:c-1', { ...RECORD, test_case_identifier: { source_ref: map }, branch_conditions: [{ ...row, quote: row.line, source_refs }] }, data, scope)!.branch_notes![0]!.lines;
  assert.deepEqual([quoting(`${map}/kityminder@1/n/p`), quoting(map), quoting(`${map}/kityminder@1/n/p`, MANUAL)], [undefined, undefined, [{ line: row.line, sources_say: [`${PLACE}: “${row.line}”`] }]]);
  // What an auditor judged of a plan under a record without the list says nothing of the same plan under one that quotes a source.
  const record = { ...RECORD, branch_conditions: [row] }, projected = planSubject({ item: { id: 'doc-1:c-1', fields, late: { recomposition: { record } } } }), input = subjectOf(data) as unknown as { subject: Record<string, unknown> };
  Object.assign(input.subject, { path: projected.path, branch_notes: projected.branch_notes, recomposition: projected.recomposition });
  const codes = (sha: string) => { data.fidelity = { ...verdict(brief, [['a2', 'preserved', [1]], ['a3', 'preserved', [2]]]), brief_sha256: sha }; return checkScenarioFidelity(input).map((one) => one.code ?? one.verdict); };
  assert.deepEqual([codes(fidelityBrief('doc-1:c-1', record, data, scope)!.brief_sha256), codes(of().brief_sha256)], [['pass'], ['case-compile.fidelity_stale']]);
});

test('the brief names the services of the inventory that the plan goes to, with what a command has from there; a verdict given before briefs did so still stands', () => {
  const at = (name: string, application: string, ip: string, port: number, more: object = {}) => ({ name, application, ip, port, host: 'console', proto: 'tcp' as const, ...more }), file = { path: '/srv/a.tgz', bytes: 134, sha256: 'a'.repeat(64) };
  const services = serviceFacts({ services: [at('sftp-a', 'sftp', '192.0.2.21', 12022, { auth_ref: 'vault:x', file }), at('scp-a', 'scp', '192.0.2.21', 12022), at('ftp-a', 'ftp', '192.0.2.21', 18021), at('https-a', 'https', '192.0.2.71', 443), at('web', 'http', '192.0.2.21', 18080), { host: 'console', ip: '192.0.2.21', port: 99, proto: 'tcp' }] });
  const names = (...commands: string[]): string[] => servicesReached(services, commands).map((line) => line.split(' ')[2]!);
  assert.deepEqual(names('fetch "sftp://user@192.0.2.21:12022/srv/a.tgz -v"'), ['sftp-a'], 'the scheme tells it from another service of the same port');
  assert.deepEqual(names('fetch "ftp://192.0.2.21/b.txt"', 'fetch "https://192.0.2.71/b.txt"', 'widget peer 192.0.2.21:18080'), ['ftp-a', 'https-a', 'web']);
  assert.deepEqual(names('ping 192.0.2.21', 'fetch "http://192.0.2.21:9/"', 'fetch "http://192.0.2.215:18080/"', 'fetch "http://1192.0.2.21:18080/"'), [], 'an address alone, another port and a longer address name none of them');
  assert.deepEqual(servicesReached(services, ['fetch "sftp://192.0.2.21:12022/x"']), ['sftp service sftp-a at 192.0.2.21:12022 with the file /srv/a.tgz (134 bytes); the executor logs in with the account and password of the service where a command carries no password']);
  // A service that the plan sets up itself is told as one, whether the inventory or the rules of the executor say so.
  const byPlan = (bed: object[], responders?: Parameters<typeof serviceFacts>[1]): boolean[] => serviceFacts({ services: bed as never }, responders).map((one) => /the plan to set this service up/.test(servicesReached([one], [`fetch "https://${one.ip}/"`])[0]!));
  const tls = at('https-a', 'https', '192.0.2.71', 443), other = at('https-b', 'https', '192.0.2.72', 443);
  assert.deepEqual([byPlan([tls, other], [{ name: 'https-a', temporary_tls_endpoint: true }, { name: 'https-b' }]), byPlan([{ ...tls, temporary_tls_endpoint: true }, { ...other, provisioned_in_task: true }]), byPlan([tls])], [[true, false], [true, true], [false]]);
  // Release 3.46.0 did not say so. The digest is the one that it computed of this plan, and what was judged under it is known.
  const goes = { steps: [{ object: 'client0', method: 'cmd', args: ['fetch "https://192.0.2.71/b.txt"'], keywords: {} }, { object: 'dut0', method: 'cmd', args: ['show interface eth0'], keywords: {} }], expects: [{ text: 'UP', after: 2 }] };
  const setUp = fidelityScope({}, { groups: [{ kind: 'case-compile', services: serviceFacts({ services: [{ ...tls, temporary_tls_endpoint: true }] }) }] }), of346 = '7cebf050279d9d56cdd6a96e745720879c76ecbbfdc3aaf442b462448889f6f4', now = fidelityBrief('doc-1:c-1', RECORD, goes, setUp)!;
  assert.equal(earlierBriefDigest('1.8.0', 'doc-1:c-1', RECORD, goes, setUp), of346);
  assert.deepEqual([now.brief_sha256 === of346, fidelityProblems(now, { ...verdict(now, [['a2', 'preserved', [1]], ['a3', 'preserved', [2]]]), brief_sha256: of346 }).problems], [false, []]);
  // The run record has them for the program that writes the brief, and the Hub takes them from the inventory of the run.
  const data = plan() as { steps: Array<{ args: string[] }> }; data.steps[0]!.args = ['fetch "sftp://192.0.2.21:12022/x"'];
  const run = { groups: [{ kind: 'case-compile', services }] }, told = fidelityBrief('doc-1:c-1', RECORD, data, fidelityScope({}, run))!, untold = fidelityBrief('doc-1:c-1', RECORD, data, fidelityScope({}, {}))!;
  assert.deepEqual([told.services?.length, untold.services, told.question.length - untold.question.length, told.question.at(-1) === untold.question.at(-1)], [1, undefined, 1, true]);
  const released = { ...verdict(untold, [['a2', 'preserved', [1]], ['a3', 'preserved', [2]]]), brief_sha256: earlierBriefDigest('1.5.0', 'doc-1:c-1', RECORD, data, fidelityScope({}, run))! };
  assert.deepEqual([fidelityProblems(told, released), fidelityProblems(untold, released)].map((one) => 'problems' in one ? one.problems : one), [[], []]);
  assert.equal(fidelityBrief('doc-1:c-1', RECORD, plan(), fidelityScope({}, run))!.brief_sha256, fidelityBrief('doc-1:c-1', RECORD, plan(), fidelityScope({}, {}))!.brief_sha256, 'a plan that goes to no service has the brief it had');
});

test('the brief says what a command of the plan has in the place of an address or a network in the same command of the author, whether or not the plan declares it', () => {
  const pairs = (author: string, ...planned: string[]) => placedAddresses([author], planned).map(({ from, to }) => `${from}>${to}`);
  assert.deepEqual(pairs('rule add record r1 1 "198.51.100.0/24" 3', 'rule on', 'rule add record "r1" 1 "192.0.2.0/24" 3'), ['198.51.100.0/24>192.0.2.0/24'], 'quotes are no difference');
  assert.deepEqual(pairs('peer 2001:db8:1::9 port 53', 'peer 2001:db8:2::70 port 53'), ['2001:db8:1::9>2001:db8:2::70']);
  assert.deepEqual([pairs('rule r1 1 198.51.100.0/24 3', 'rule r1 2 192.0.2.0/24 3'), pairs('peer 198.51.100.9', 'peer 198.51.100.9'), pairs('peer 198.51.100.9', 'peer 2001:db8::9'), pairs('peer 198.51.100.9', 'peer web')], [[], [], [], []], 'another value of the command, no change, another family, and a name');
  assert.deepEqual(pairs('peer 198.51.100.9', 'peer 192.0.2.7', 'peer 192.0.2.8'), [], 'which of two stands for it is not said');
  // The recomposition allows an address of the server for a network that the rule must not match. The plan has another one, and that is what the auditor reads.
  const record = { ...RECORD, test_inputs: { actions: [{ atom_id: 'a2', text: '规则 198.51.100.9/32 生效', adaptation: { adapted_text: '规则', commands: ['rule r1 4 "198.51.100.9/32" 1'] }, parameter_bindings: [] }] }, traceability: { source_atoms: [{ id: 'a1', kind: 'intent', text: '合成意图' }, { id: 'a2', kind: 'action', text: '规则 198.51.100.9/32 生效' }, { id: 'a4', kind: 'expectation', text: '放行' }] }, rebindings: [{ slot_id: 's', original_literal: '198.51.100.9/32', seat: 'server', address_family: 'ipv4' }] };
  const data = plan() as { steps: Array<{ args: string[] }> }, before = fidelityBrief('doc-1:c-1', record, data)!;
  data.steps[0]!.args = ['rule r1 4 192.0.2.70/32 1'];
  const brief = fidelityBrief('doc-1:c-1', record, data)!;
  assert.deepEqual([brief.addresses, brief.addresses?.some((line) => line.includes('address of server'))], [['the plan has 192.0.2.70/32 where the author has 198.51.100.9/32'], false]);
  assert.ok(!(before.addresses ?? []).some((line) => line.includes('192.0.2.70')));
});

test('only the context selected by the actual object, method and keyword reaches the auditor', () => {
  const declared = { segment: 'east', identity: 'operator' };
  const session = { id: 's1', object: 'device0', method: 'managed', ...declared };
  const scope = fidelityScope({ execution_context: declared }, { groups: [{ kind: 'case-compile', execution_contexts: [session, { ...session, id: 's2', identity: 'unused' }] }] });
  const record = { ...RECORD, execution_context: { identity: 'writer-claim' } };
  const call = { object: session.object, method: session.method, args: ['show widget'], keywords: { context: session.id } };
  const bound = fidelityBrief('doc-1:c-1', record, { blocks: [{ kind: 'STEP', call }] }, scope)!;
  assert.deepEqual([bound.blocks[0].runs_in, bound.runs_in], [declared, declared]);
  assert.ok(!JSON.stringify(bound).includes('writer-claim') && !JSON.stringify(bound).includes('unused'));
  const changed = fidelityBrief('doc-1:c-1', record, { blocks: [{ kind: 'STEP', call }] }, { ...scope, execution_contexts: [{ ...session, segment: 'west' }] })!;
  assert.notEqual(bound.brief_sha256, changed.brief_sha256);
  const flat = fidelityBrief('doc-1:c-1', record, { steps: [call] }, scope)!;
  assert.deepEqual(flat.blocks[0].runs_in, declared);
  for (const delta of [{ method: 'other' }, { object: 'device1' }, { keywords: { context: 'other' } }]) {
    const unbound = fidelityBrief('doc-1:c-1', record, { blocks: [{ kind: 'STEP', call: { ...call, ...delta }, execution_context: declared }] }, scope)!;
    assert.equal(unbound.blocks[0].runs_in, undefined);
  }
});

test('the brief carries the measured length of every long literal, so nothing is counted by eye', () => {
  const name = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`;
  const data = plan(); (data.steps as Array<Record<string, unknown>>)[0].args = [`widget name "${name}" short-name`];
  (data.expects as Array<Record<string, unknown>>)[0].text = name;
  const brief = fidelityBrief('doc-1:c-1', RECORD, data)!;
  assert.deepEqual(brief.lengths_counted_by_program, [{ literal: name, length: 253, labels: [63, 63, 63, 61] }], 'once per literal, quotes stripped, short words left out');
  assert.deepEqual(fidelityState('doc-1:c-1', RECORD, data)!.literal_lengths, brief.lengths_counted_by_program);
  const keys = literalLengths([{ z: 'z'.repeat(40), a: 'y'.repeat(40) }]).map((row) => row.literal[0]);
  assert.deepEqual(keys, literalLengths([{ a: 'y'.repeat(40), z: 'z'.repeat(40) }]).map((row) => row.literal[0]));
  assert.deepEqual(literalLengths(['plain words only', 'x'.repeat(31)]), []);
});

test('pure verdict and embedded envelope share validation while identity is written by the tool', () => {
  const brief=fidelityBrief('doc-1:c-1',RECORD,plan())!;
  const full=verdict(brief,[['a2','preserved',[1]],['a3','preserved',[2]]]);
  const {brief_sha256: _digest,...pure}=full;
  assert.deepEqual(fidelityJudgmentProblems(brief,pure),fidelityProblems(brief,full));
  assert.deepEqual(embedFidelity(brief,pure),full);
  assert.ok(fidelityJudgmentProblems(brief,full).problems.some(p=>p.code==='fidelity_shape'));
});

test('optional author_step_refs, model_disclosure and model_judgment are supported cleanly while preserving digest without them', () => {
  const plainBrief = fidelityBrief('doc-1:c-1', RECORD, plan())!;
  const annotatedPlan = plan();
  (annotatedPlan.steps as Array<Record<string, unknown>>)[0]!.author_step_refs = ['a2'];
  const annotatedBrief = fidelityBrief('doc-1:c-1', RECORD, annotatedPlan)!;
  assert.notEqual(annotatedBrief.brief_sha256, plainBrief.brief_sha256);
  assert.deepEqual(annotatedBrief.blocks[0].author_steps, ['a2']);

  const pureWithMeta = {
    disclosure: verdict(annotatedBrief, [['a2', 'preserved', [1]], ['a3', 'preserved', [2]]]).disclosure,
    model_disclosure: {
      status: '未确认',
      decided_by: '模型',
      model_version: 'plumb-27b-0.5.0',
      request_sha256: 'a'.repeat(64),
      review_required_steps: [],
    },
    steps: [
      {
        n: 'a2',
        verdict: 'preserved',
        step_indices: [1],
        rationale: '第 1 步覆盖作者步骤 a2',
        model_judgment: {
          status: '未确认',
          decided_by: '模型',
          model_version: 'plumb-27b-0.5.0',
          task: 'sequence',
          choice: '保持',
          confidence: 0.94,
          gate: { action: 'pass' },
          request_sha256: 'b'.repeat(64),
        },
      },
      {
        n: 'a3',
        verdict: 'preserved',
        step_indices: [2],
        rationale: '第 2 步覆盖作者步骤 a3',
      },
    ],
  };
  assert.deepEqual(fidelityJudgmentProblems(annotatedBrief, pureWithMeta).problems, []);
  const okWithMeta = embedFidelity(annotatedBrief, pureWithMeta);
  assert.equal(okWithMeta.brief_sha256, annotatedBrief.brief_sha256);
  assert.deepEqual(fidelityProblems(annotatedBrief, okWithMeta).problems, []);

  const badStatus = { ...okWithMeta, model_disclosure: { status: '已确认', decided_by: '模型', model_version: 'plumb-27b-0.5.0' } };
  assert.deepEqual(fidelityProblems(annotatedBrief, badStatus).problems.map((p) => p.code), ['fidelity_shape']);

  const badConf = {
    ...okWithMeta,
    steps: [
      {
        ...(pureWithMeta.steps[0] as Record<string, unknown>),
        model_judgment: { status: '未确认', decided_by: '模型', model_version: 'plumb-27b-0.5.0', task: 'sequence', choice: '保持', confidence: 1.5 },
      },
      pureWithMeta.steps[1],
    ],
  };
  assert.deepEqual(fidelityProblems(annotatedBrief, badConf).problems.map((p) => p.code), ['fidelity_shape']);
});

test('the state has the reasons and the evidence of every prerequisite on an action', () => {
  const parts = [
    {atom_id:'a1',status:'missing', summary:'first prerequisite',source_refs:['widget first']},
    {atom_id:'a1',status:'missing', summary:'second prerequisite',source_refs:['widget second']},
  ];
  const input = { ...RECORD, preconditions:[{...parts[0],parts}] };
  const result = fidelityState('doc-1:c-1',input,plan())!;
  const flat = fidelityState('doc-1:c-1',{...RECORD,preconditions:parts},plan())!;
  assert.deepEqual(result,flat);
  assert.deepEqual(result.exemptions.map((row) => row.reason), ['first prerequisite','second prerequisite']);
  // An auditor is asked nothing of them, so they are no part of its brief; the digest of 3.39.0 still tells two records apart.
  assert.equal(fidelityBrief('doc-1:c-1',input,plan())!.brief_sha256, fidelityBrief('doc-1:c-1',RECORD,plan())!.brief_sha256);
  assert.notEqual(earlierBriefDigest('1.3.0','doc-1:c-1',input,plan()), earlierBriefDigest('1.3.0','doc-1:c-1',RECORD,plan()));
});
