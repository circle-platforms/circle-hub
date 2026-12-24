import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authoringBrief, buildCompileBrief, computeCompileBriefSha256, renderCompileBriefMd, validateCompileBrief } from './authoring-brief.ts';
import type { BriefKnowledge } from './authoring-brief.ts';
import { writerTask } from '../testing/writer-task.ts';

const ROOT = 'a'.repeat(64);

function emptyKnowledge(): BriefKnowledge {
  return { root: ROOT, nodes: new Map(), lines: new Map(), parameters: new Map() };
}

function itemWithSourceStates(prerequisites: string[]) {
  return {
    id: 'synth-doc:case-1',
    fields: {
      autoid: '990000000000000401',
      title: '合成用例：前置读位',
      expected_nodes: [],
      recomposition: {
        receipt: `rec:${'b'.repeat(64)}`,
        record: {
          schema: 'recompose-record@2',
          test_case_identifier: { id: 'synth-case', title: '合成用例：前置读位' },
          traceability: {
            source_atoms: [
              { id: 'a1', kind: 'action', text: 'synthetic action', quote_ref: `src:${'c'.repeat(64)}/n/1` },
              { id: 'a2', kind: 'action', text: 'synthetic setup', quote_ref: `src:${'c'.repeat(64)}/n/2` },
            ],
            candidates: [],
            governing_sources: [],
          },
          expected_results: { slots: [] },
          test_inputs: { actions: [] },
          open_issues: [],
          status: 'pass',
          preconditions: [
            {
              id: 'pre-a1',
              atom_id: 'a1',
              adjudication_state: 'settled',
              status: 'declared',
              summary: '合成：本条无前置',
              source_refs: [],
              adjudicated_by: null,
              exit: { owner: '程序', next: '继续' },
            },
            {
              id: 'pre-a2',
              atom_id: 'a2',
              adjudication_state: 'missing_prerequisite',
              status: 'missing',
              summary: '合成：手册点名的功能前置尚未写入计划',
              source_refs: prerequisites,
              adjudicated_by: null,
              exit: { owner: '编写模型', next: '补前置或 unmet' },
            },
          ],
        },
      },
    },
  };
}

test('buildCompileBrief lists prerequisites from record.preconditions (real shape)', () => {
  const prerequisites = [
    '合成前置甲：对端节点已登记',
    '合成前置乙：挑战码两端一致',
    '合成前置丙：启动时同步为禁用',
    '合成前置丁：软件版本前两位相同',
    '合成前置戊：主备通信正常',
  ];
  const item = itemWithSourceStates(prerequisites);
  const brief = buildCompileBrief({
    item,
    index: '16',
    knowledge: emptyKnowledge(),
    policy: null,
    round: 1,
    mode: 'initial',
  });
  assert.ok(brief, 'brief must build');
  assert.equal(brief!.materials.prerequisites.status, 'partial_recompose_only');
  assert.equal(brief!.materials.prerequisites.from_recompose_states.length, 1);
  const row = brief!.materials.prerequisites.from_recompose_states[0]!;
  assert.equal(row.atom, 'a2');
  assert.deepEqual(row.prerequisites, prerequisites);
  assert.equal(row.state, 'missing_prerequisite');
  assert.equal(row.origin, 'record.preconditions');
  const md = renderCompileBriefMd(brief!);
  for (const line of prerequisites) assert.match(md, new RegExp(line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(md, /none_declared_or_found_in_recompose/);
});

test('grouped conditions and adaptations disclose each original status, command, and evidence to the writer in order', () => {
  const item = itemWithSourceStates([]);
  const record = item.fields.recomposition.record as Record<string, unknown>;
  const missing = { id: 'pre-a1-missing', atom_id: 'a1', status: 'missing', adjudication_state: 'missing_prerequisite', summary: 'Synthetic prerequisite one', source_refs: ['source-one', 'source-two'], missing_fact: 'Missing first condition', next_action: 'Establish it first' };
  const settled = { id: 'pre-a1-settled', atom_id: 'a1', status: 'declared', adjudication_state: 'settled', summary: 'Model decision: keep second condition', source_refs: ['source-three'], adjudicated_by: null };
  const another = { id: 'pre-a1-another', atom_id: 'a1', status: 'missing', adjudication_state: 'missing_prerequisite', summary: 'Synthetic prerequisite three', source_refs: ['source-four', 'source-four'] };
  const ruling = { id: 'pre-a1-ruling', atom_id: 'a1', status: 'declared', adjudication_state: 'settled', summary: 'User decision: synthetic scope confirmation', source_refs: [] };
  record.preconditions = [{ ...missing, id: 'pre-a1', summary: 'Aggregate summary', source_refs: ['source-one', 'source-two', 'source-three', 'source-four', 'source-four'], parts: [missing, settled, another, ruling] }];
  const first = { action: 'structural_completion', adapted_text: 'First completion', commands: ['synthetic command one', 'synthetic repeat'], command_refs: ['command-ref-one', 'command-ref-repeat'], equivalence_reason: 'First basis', equivalence_refs: ['equivalence-ref-one'], load_bearing: true, conditions: ['first condition'], source_of_value: 'value-source-one' };
  const second = { action: 'parameter_change', adapted_text: 'Second completion', commands: ['synthetic command two', 'synthetic repeat'], command_refs: ['command-ref-two', 'command-ref-repeat'], equivalence_reason: 'Second basis', equivalence_refs: ['equivalence-ref-two'], load_bearing: false, conditions: ['second condition'], authority: 'authority-two', changes: [{ role: 'asserted_value', from_ref: 'old-ref', to_ref: 'new-ref' }] };
  record.test_inputs = { actions: [{ atom_id: 'a1', adaptation: { ...first, commands: [...first.commands, ...second.commands], command_refs: [...first.command_refs, ...second.command_refs], conditions: [...first.conditions, ...second.conditions], equivalence_refs: [...first.equivalence_refs, ...second.equivalence_refs], parts: [first, second] } }] };

  const brief = buildCompileBrief({ item, index: '16', knowledge: emptyKnowledge(), policy: null })!;
  assert.equal(brief.materials.prerequisites.status, 'partial_recompose_only');
  const states = brief.materials.prerequisites.from_recompose_states;
  assert.deepEqual(states.map(row => [row.atom, row.state, row.part?.id, row.part?.status, row.prerequisites]),
    [missing, settled, another, ruling].map(row => [row.atom_id, row.adjudication_state, row.id, row.status, row.source_refs]));
  assert.equal(states[0]!.part?.missing_fact, missing.missing_fact);
  assert.equal(states[0]!.part?.next_action, missing.next_action);
  assert.deepEqual(brief.task.user_rulings, [{ source: 'record.preconditions', target: 'a1', ruling: ruling.summary }], 'only the recorded user ruling is carried');
  assert.deepEqual(brief.materials.original_case.recomposition.adaptation_parts,
    [first, second].map((part, index) => ({ atom: 'a1', path: `/test_inputs/actions/0/adaptation/parts/${index}`, ...part })));
  assert.deepEqual(brief.materials.original_case.recomposition.equivalence_notes, ['First basis', 'Second basis']);
  assert.equal(validateCompileBrief(brief, item).ok, true);
  const plain = authoringBrief(item, '16', emptyKnowledge(), null)!.text;
  const md = renderCompileBriefMd(brief);
  const phrases = ['Synthetic prerequisite one', 'Model decision: keep second condition', 'Synthetic prerequisite three', 'source-one', 'source-two', 'source-three', 'source-four', 'Missing first condition', 'Establish it first', 'synthetic command one', 'synthetic command two', 'first condition', 'second condition'];
  for (const text of [plain, md]) {
    for (const phrase of [...phrases, 'First basis', 'Second basis', 'command-ref-one', 'command-ref-two', 'equivalence-ref-one', 'equivalence-ref-two', 'value-source-one', 'authority-two', 'new-ref']) assert.ok(text.includes(phrase), `missing ${phrase}`);
    assert.ok(text.indexOf('/adaptation/parts/0') < text.indexOf('/adaptation/parts/1'));
  }
  // Why a command stands for the author's words is for the audit. Its writer is given the commands, the conditions and what is missing, each once.
  const task = writerTask({ brief });
  for (const phrase of phrases) assert.ok(task.includes(phrase), `missing ${phrase}`);
  assert.ok(task.indexOf('First completion') < task.indexOf('Second completion') && !task.includes('First basis'));
  for (const text of [plain, md, task]) {
    assert.equal(text.match(/synthetic repeat/g)?.length, 2, 'the repeated command is retained');
    assert.ok(!text.includes('Aggregate summary'));
  }
  const lost = structuredClone(brief);
  lost.materials.prerequisites.from_recompose_states.shift();
  lost.materials.original_case.recomposition.adaptation_parts!.pop();
  lost.brief_sha256 = computeCompileBriefSha256(lost);
  assert.equal(validateCompileBrief(lost, item).ok, false, 'a refreshed digest does not prove all parts were kept');
});

test('the writer sees apart what the plan has to set up, what a source says and what the recomposer concludes', () => {
  const item = itemWithSourceStates([]), record = item.fields.recomposition.record as Record<string, unknown>;
  const row = (id: string, adjudication_state: string, status: string, summary: string) => ({ id, atom_id: 'a1', status, adjudication_state, summary, source_refs: ['source-' + id], adjudicated_by: null, exit: { owner: '程序', next: '继续' } });
  record.preconditions = [row('says', 'settled', 'declared', '“间隔是两次探测之间的秒数”'), row('needs', 'missing_prerequisite', 'missing', '先启用合成功能')];
  record.open_issues = [{ atom: 'a1', missing: '没有写多久生效', conclusion: '推断：马上生效', next_action: '编写时确定', audience: '编写模型', due: '脚本编写之前' }];
  const text = renderCompileBriefMd(buildCompileBrief({ item, index: '16', knowledge: emptyKnowledge(), policy: null })!);
  const inOrder = (phrases: string[]) => { const at = phrases.map((phrase) => text.indexOf(phrase)); assert.ok(at.every((place, index) => place > (at[index - 1] ?? -1)), JSON.stringify(at) + text); };
  // The check of a record looks whether the sources exist, not whether they say that a condition is needed: many rows cite only the sentence of the author.
  inOrder(['The recomposer judges that the steps need this and that the test case does not mention it. The plan sets it up:', '先启用合成功能', "The recomposer takes this from the sources behind it. What the sentence says beyond them is the recomposer's own:", '“间隔是两次探测之间的秒数”']);
  inOrder(['没有写多久生效', 'The recomposer concludes, and no source says: 推断：马上生效']);
  // Whose turn it is stands in every row and is the writer's; that nobody has confirmed the rows is said once, at the head.
  for (const absent of ['adjudicated_by: null', '编写模型', '脚本编写之前', '程序']) assert.ok(!text.includes(absent), absent);
});

test('buildCompileBrief discloses when preconditions is missing instead of claiming none', () => {
  const item = {
    id: 'synth-doc:case-2',
    fields: {
      autoid: '990000000000000402',
      title: '合成用例：缺 states 形状',
      recomposition: {
        receipt: `rec:${'d'.repeat(64)}`,
        record: {
          schema: 'recompose-record@2',
          test_case_identifier: { id: 'synth-case-2', title: '合成用例：缺 states 形状' },
          traceability: { source_atoms: [] },
          expected_results: { slots: [] },
          test_inputs: { actions: [] },
          open_issues: [],
          adjudication: { states: [{ atom: 'a1', state: 'missing_prerequisite', prerequisites: ['旧路径前置'], reason: '不应再读' }] },
        },
      },
    },
  };
  const brief = buildCompileBrief({
    item,
    index: '17',
    knowledge: emptyKnowledge(),
    policy: null,
    round: 1,
    mode: 'initial',
  });
  assert.ok(brief);
  assert.equal(brief!.materials.prerequisites.status, 'recompose_states_unreadable');
  assert.equal(brief!.materials.prerequisites.from_recompose_states.length, 0);
  assert.match(brief!.materials.prerequisites.scan_reason, /Cannot read|preconditions/);
  assert.match(brief!.materials.prerequisites.scan_reason, /recomposition record shape/);
  assert.doesNotMatch(brief!.materials.prerequisites.scan_reason, /receipt|回执/);
  assert.doesNotMatch(JSON.stringify(brief!.materials.prerequisites), /旧路径前置/);
});

test('buildCompileBrief lists user rulings from record.preconditions settled「使用者决定：」', () => {
  const ruling = '使用者决定：合成决定——保留原步骤，本条先不编';
  const item = {
    id: 'synth-doc:case-3',
    fields: {
      autoid: '990000000000000403',
      title: '合成用例：使用者决定读位',
      expected_nodes: [],
      recomposition: {
        receipt: `rec:${'e'.repeat(64)}`,
        record: {
          schema: 'recompose-record@2',
          test_case_identifier: { id: 'synth-case-3', title: '合成用例：使用者决定读位' },
          traceability: { source_atoms: [{ id: 'a1', kind: 'intent', text: 'synthetic intent', quote_ref: `src:${'c'.repeat(64)}/n/1` }], candidates: [], governing_sources: [] },
          expected_results: { slots: [] },
          test_inputs: { actions: [] },
          open_issues: [],
          status: 'pass',
          preconditions: [
            {
              id: 'pre-a1',
              atom_id: 'a1',
              adjudication_state: 'settled',
              status: 'declared',
              summary: ruling,
              source_refs: [],
              adjudicated_by: null,
              exit: { owner: '程序', next: '按决定继续或排除' },
            },
          ],
          adjudication: {
            states: [{ atom: 'a1', state: 'settled', reason: '使用者决定：旧路径诱饵，不得出现在任务书' }],
          },
        },
      },
    },
  };
  const brief = buildCompileBrief({
    item,
    index: '18',
    knowledge: emptyKnowledge(),
    policy: null,
    round: 1,
    mode: 'initial',
  });
  assert.ok(brief);
  assert.equal(brief!.task.user_rulings.length, 1);
  assert.equal(brief!.task.user_rulings[0]!.source, 'record.preconditions');
  assert.equal(brief!.task.user_rulings[0]!.target, 'a1');
  assert.equal(brief!.task.user_rulings[0]!.ruling, ruling);
  assert.doesNotMatch(JSON.stringify(brief!.task.user_rulings), /旧路径诱饵/);
});

test('buildCompileBrief does not take user rulings from record.adjudication.states', () => {
  const item = {
    id: 'synth-doc:case-4',
    fields: {
      autoid: '990000000000000404',
      title: '合成用例：无 preconditions 裁定诱饵',
      recomposition: {
        receipt: `rec:${'f'.repeat(64)}`,
        record: {
          schema: 'recompose-record@2',
          test_case_identifier: { id: 'synth-case-4', title: '合成用例：无 preconditions 裁定诱饵' },
          traceability: { source_atoms: [] },
          expected_results: { slots: [] },
          test_inputs: { actions: [] },
          open_issues: [],
          adjudication: {
            states: [{ atom: 'a9', state: 'settled', reason: '使用者决定：仅写在 adjudication，不应进任务书' }],
          },
        },
      },
    },
  };
  const brief = buildCompileBrief({
    item,
    index: '19',
    knowledge: emptyKnowledge(),
    policy: null,
    round: 1,
    mode: 'initial',
  });
  assert.ok(brief);
  assert.equal(brief!.task.user_rulings.length, 0);
  assert.doesNotMatch(JSON.stringify(brief!.task.user_rulings), /仅写在 adjudication/);
});
