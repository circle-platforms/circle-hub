import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCompileBrief, renderCompileBriefMd } from './authoring-brief.ts';
import type { BriefKnowledge } from './authoring-brief.ts';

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
