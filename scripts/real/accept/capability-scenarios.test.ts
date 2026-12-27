// The four capability scenarios against scripted turn logs (synthetic tool results; no real client, no real review):
// each scenario starts its run with the right pack and inputs on turn 0, ends on turn 1, and its checks hold on a
// Hub-shaped answer and fail on a wrong one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { LoggedTurn, Scenario } from '../lib/accept.ts';
import type { Row } from '../lib/answer.ts';
import type { Check } from '../lib/report.ts';
import { RECORD, RESULT, boardTurns, figures, refusalText, runTexts, turnsOf, type SyntheticBoard } from '../testing/hub-answer.ts';
import caseLocation from './case-location.ts';
import maintenanceSweep, { type SweepGold } from './maintenance-sweep.ts';
import qualityBoard, { type BoardGold } from './quality-board.ts';
import regressionScope, { type ScopeGold } from './regression-scope.ts';
import templateGap from './template-gap.ts';
import traceability from './traceability.ts';

const failed = (scenario: Scenario, turns: LoggedTurn[]): Check[] => scenario.check(turns).filter((c) => !c.ok);
/** The answers of a run whose projection noted this of the whole run. */
const noted = (items: Row[], note: Row): LoggedTurn[] => turnsOf(runTexts({ result: null, items, parts: { 'groups/0': { unplaced: 0, skipped_from: 0, skipped_to: 0, ...note } } }));

/** The bare turn shape the scripted model hands to respond(). */
const turn = (index: number) => ({ index, system: null, messages: [], tools: [], toolResults: [] });

describe('regression-scope scenario', () => {
  const gold: ScopeGold = {
    caseCommandsUnplaced: 0,
    product: 'famx',
    earlier: 'Rel_FAMX_10_6_1_56',
    later: 'Rel_FAMX_10_6_1_57',
    changed: ['/commands/demo/pool/add', '/commands/demo/show'],
    removed: ['/commands/demo/pool/delete'],
    kinds: [
      { path: '/commands/demo/pool/add', kind: 'modified' },
      { path: '/commands/demo/show', kind: 'modified' },
      { path: '/commands/demo/pool/delete', kind: 'removed' },
    ],
    inScope: [{ id: '9001:c-1', path: '/commands/demo/pool/add' }],
    outOfScope: ['9001:c-9'],
  };
  const scenario = regressionScope(gold);
  test('starts the run with the impact view of the build pair on turn 0', () => {
    assert.deepEqual(scenario.respond(turn(0)), [
      { tool: 'mcp__hub__start_run', input: { pack: 'regression-scope', inputs: { impact: { external: 'knowledge:impact:famx:Rel_FAMX_10_6_1_56..Rel_FAMX_10_6_1_57?changed=definition&attached=case&attached_fields=document,node,title,priority,negative&catalog=commands@1' }, facets: { external: 'knowledge:facets:famx:Rel_FAMX_10_6_1_57?kind=case&by=commands' } } } },
    ]);
    const [, started, read] = noted([], {});
    assert.deepEqual(scenario.respond({ ...turn(1), toolResults: started!.toolResults }), [{ tool: 'mcp__hub__get_nodes', input: { reference: `${RECORD}#/groups/0` } }]);
    assert.deepEqual(scenario.respond({ ...turn(2), toolResults: read!.toolResults }), [{ text: '对比完成。' }]);
  });
  const considered = [{ path: '/commands/demo/pool/add', change: 'modified' }, { path: '/commands/demo/show', change: 'modified' }];
  const details = [considered[0]!, { path: '/commands/demo/pool/delete', change: 'removed' }, considered[1]!];
  const item = (id: string, detail = 0): Row => ({ id, fields: { reasons: [{ detail, change: 'modified' }] } });
  test('holds on a Hub-shaped answer and fails on a wrong path set or a stray case', () => {
    assert.deepEqual(failed(scenario, noted([item('9001:c-1')], { considered, details })), []);
    const wrong: Array<[string, LoggedTurn[]]> = [
      ['a path that did not change', noted([item('9001:c-1')], { considered: [considered[0]!, { path: '/commands/demo/other', change: 'modified' }], details })],
      ['a path of another change', noted([item('9001:c-1')], { considered, details: details.map((row) => ({ ...row, change: 'added' })) })],
      ['a case on another path', noted([item('9001:c-1', 2)], { considered, details })],
      ['a case off the changed paths', noted([item('9001:c-1'), item('9001:c-9')], { considered, details })],
      ['an answer that is an error', turnsOf([refusalText('SOURCE_UNAVAILABLE')])],
      ['paths that were not read', noted([item('9001:c-1')], { considered, details }).slice(0, 2)],
    ];
    for (const [name, turns] of wrong) assert.ok(failed(scenario, turns).length > 0, name);
    assert.ok(failed(scenario, turnsOf([refusalText('SOURCE_UNAVAILABLE')])).some((c) => c.name.includes('9001:c-9')), 'a scope that was not read does not prove that a case is outside it');
  });
});

describe('maintenance-sweep scenario', () => {
  const gold: SweepGold = {
    caseCommandsUnplaced: 0,
    product: 'famx',
    earlier: 'Rel_FAMX_10_6_1_56',
    later: 'Rel_FAMX_10_6_1_57',
    cases: [
      { id: '9001:c-2', path: '/commands/demo/pool/delete', removed: true },
      { id: '9001:c-1', path: '/commands/demo/pool/add', removed: false },
    ],
  };
  const scenario = maintenanceSweep(gold);
  test('starts the run on turn 0', () => {
    assert.deepEqual(scenario.respond(turn(0)), [
      { tool: 'mcp__hub__start_run', input: { pack: 'maintenance-sweep', inputs: { impact: { external: 'knowledge:impact:famx:Rel_FAMX_10_6_1_56..Rel_FAMX_10_6_1_57?changed=definition&attached=case&attached_fields=document,node,title&catalog=commands@1' }, facets: { external: 'knowledge:facets:famx:Rel_FAMX_10_6_1_56?kind=case&by=commands' } } } },
    ]);
  });
  test('holds when removed and changed cases sit on their paths with their marks', () => {
    const items = [{ id: '9001:c-1', fields: { reasons: [{ detail: 0, change: 'modified' }] } }, { id: '9001:c-2', fields: { reasons: [{ detail: 1, change: 'removed' }] } }];
    const added = { path: '/commands/demo/pool/add', change: 'modified', fields: [{ path: '/help', before: '旧', after: '新' }] }, deleted = { path: '/commands/demo/pool/delete', change: 'removed', fields: [] };
    assert.deepEqual(failed(scenario, noted(items, { details: [added, deleted] })), []);
    for (const [name, details] of Object.entries({
      'a removed case on another path': [added, { ...deleted, path: '/commands/demo/show' }],
      'a removed command that is only modified': [added, { ...deleted, change: 'modified' }],
      'a changed case without a field difference': [{ ...added, fields: [] }, deleted],
    })) assert.ok(failed(scenario, noted(items, { details })).length > 0, name);
    assert.ok(failed(scenario, noted(items.slice(0, 1), { details: [added, deleted] })).length > 0, 'a case that the sweep does not list');
  });
});

test('traceability starts the run with both index views on turn 0', () => {
  const scenario = traceability({ product: 'famx', build: 'Rel_FAMX_10_6_1_57', defects: [{ bug: '7300', status: 'fixed', cases: [] }, { bug: '7402', status: 'known', cases: [] }] });
  assert.deepEqual(scenario.respond(turn(0)), [
    {
      tool: 'mcp__hub__start_run',
      input: {
        pack: 'traceability',
        inputs: {
          defects: { external: 'knowledge:index:famx:Rel_FAMX_10_6_1_57?kind=defect&key=bug&only=7300,7402' },
          cases: { external: 'knowledge:index:famx:Rel_FAMX_10_6_1_57?kind=case&key=defects&fields=document,node,title,system' },
        },
      },
    },
  ]);
});

describe('quality-board scenario', () => {
  const gold: BoardGold = {
    product: 'famx',
    build: 'Rel_FAMX_10_6_1_57',
    totals: { cases: 20, missing: 1, vague: 1, negative: 1 },
    groups: [{ label: '10.6/SSL', cases: 20, missing: 1, vague: 1, negative: 1 }],
  };
  const scenario = qualityBoard(gold);

  test('starts the run with the facet view on turn 0', () => {
    assert.deepEqual(scenario.respond(turn(0)), [
      { tool: 'mcp__hub__start_run', input: { pack: 'quality-board', inputs: { facets: { external: 'knowledge:facets:famx:Rel_FAMX_10_6_1_57?kind=case&by=line,module,has_expected,vague_expected,negative' } } } },
    ]);
  });

  const twenty = { cases: 20, missing: 1, vague: 1, negative: 1 };
  const board = (changes: SyntheticBoard = {}): LoggedTurn[] => boardTurns({ groups: { '10.6/SSL': figures(twenty) }, totals: { ...twenty, ratios: figures(twenty).ratios }, ...changes });

  test('reads the claims of the whole run, where the totals are', () => {
    assert.deepEqual(scenario.respond({ ...turn(1), toolResults: board()[1]!.toolResults }), [{ tool: 'mcp__hub__get_nodes', input: { reference: `${RESULT}#/cross_item` } }]);
  });

  test('holds on matching totals, shares and groups', () => assert.deepEqual(failed(scenario, board()), []));

  for (const [name, changes] of Object.entries({
    'one total count is off by one': { totals: { ...twenty, missing: 2, ratios: figures(twenty).ratios } },
    'a share is wrong': { totals: { ...twenty, ratios: { ...figures(twenty).ratios, vague: { num: 1, den: 17 } } } },
    'a group has other counts': { groups: { '10.6/SSL': figures({ ...twenty, cases: 19 }) } },
    'the totals contradict their view': { totals: { ...twenty, ratios: figures(twenty).ratios }, verdict: 'fail' },
    'the limitation is missing': { words: 'Passed: Totals: synthetic.' },
  } satisfies Record<string, SyntheticBoard>)) test(`fails when ${name}`, () => assert.ok(failed(scenario, board(changes)).length > 0));
});

describe('product line unbinding in start_run inputs', () => {
  test("a start_run input does not carry product", async () => {
    const scenarios = [
      regressionScope({ caseCommandsUnplaced: 0, product: 'famx', earlier: 'b1', later: 'b2', changed: [], removed: [], inScope: [], outOfScope: [] }),
      maintenanceSweep({ caseCommandsUnplaced: 0, product: 'famx', earlier: 'b1', later: 'b2', cases: [] }),
      traceability({ product: 'famx', build: 'b1', defects: [] }),
      qualityBoard({ product: 'famx', build: 'b1', groups: [] }),
    ];
    for (const s of scenarios) {
      const calls = (await s.respond(turn(0))) as Array<{ tool?: string; input?: Record<string, unknown> }>;
      assert.equal(calls.length, 1);
      assert.equal(calls[0].tool, 'mcp__hub__start_run');
      assert.ok(calls[0].input !== null && typeof calls[0].input === 'object');
      assert.equal(
        Object.hasOwn(calls[0].input, 'product'),
        false,
        `${s.name} 的 mcp__hub__start_run 输入不应包含 product`,
      );
    }
  });
});

describe('unversioned pack names in start_run inputs', () => {
  test("every mcp__hub__start_run under scripts/real/accept has a pack with no @ version", async () => {
    // 1. Static scan: scan all scenario source files in scripts/real/accept
    const dir = import.meta.dirname;
    const scenarioFiles = fs
      .readdirSync(dir)
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts') && name !== 'checks.ts');
    assert.ok(scenarioFiles.length >= 6, `expected at least 6 scenario files, found ${scenarioFiles.length}`);

    for (const file of scenarioFiles) {
      const content = fs.readFileSync(path.join(dir, file), 'utf8');
      const versionedPackMatch = /pack(?:[:=]|\s*:)\s*['"`]([^'"`]+@[0-9][^'"`]*)['"`]/.exec(content);
      assert.equal(
        versionedPackMatch,
        null,
        `${file} 中的 pack 不能带 @ 版本，实际写了: ${versionedPackMatch?.[1]}`,
      );
    }

    // 2. Runtime invocation: verify turn 0 start_run input of all scenarios
    const allScenarios = [
      caseLocation({ document: '90001', product: 'famx', line: '10.6.1' }),
      templateGap({ document: '90001', cases: 10 }),
      regressionScope({ caseCommandsUnplaced: 0, product: 'famx', earlier: 'b1', later: 'b2', changed: [], removed: [], inScope: [], outOfScope: [] }),
      maintenanceSweep({ caseCommandsUnplaced: 0, product: 'famx', earlier: 'b1', later: 'b2', cases: [] }),
      traceability({ product: 'famx', build: 'b1', defects: [] }),
      qualityBoard({ product: 'famx', build: 'b1', groups: [] }),
    ];

    for (const s of allScenarios) {
      const calls = (await s.respond(turn(0))) as Array<{ tool?: string; input?: Record<string, unknown> }>;
      assert.equal(calls.length, 1);
      assert.equal(calls[0].tool, 'mcp__hub__start_run');
      assert.ok(calls[0].input !== null && typeof calls[0].input === 'object');
      const pack = calls[0].input.pack;
      if (typeof pack !== 'string') {
        assert.fail(`${s.name} 的 pack 应该是字符串，实际为 ${typeof pack}`);
      }
      assert.ok(!pack.includes('@'), `${s.name} 的 pack 不应包含 @ 版本号，实际为 ${pack}`);
    }
  });
});

for (const name of ['regression-scope', 'maintenance-sweep']) test(`${name} validates independent count before client work and refuses prior-run disclosure exports`, () => {
  const base = { product: 'synthetic', earlier: 'Earlier', later: 'Later', changed: [], removed: [], inScope: [], outOfScope: [], cases: [], caseCommandsUnplaced: 0 };
  const make = (value: unknown) => name === 'regression-scope' ? regressionScope(value as ScopeGold) : maintenanceSweep(value as SweepGold);
  assert.throws(() => make({ ...base, caseCommandsUnplaced: undefined }), /caseCommandsUnplaced.*totals.unplaced/);
  assert.throws(() => make({ ...base, caseCommandsUnplaced: -1 }), /caseCommandsUnplaced/);
  assert.throws(() => make({ ...base, unplaced: 4 }), /unplacedRun/);
  for(const actual of [4,7])assert.throws(()=>make({...base,unplaced:4,unplacedRun:{run:{groups:[{kind:name,message:`有 ${actual} 个用例没有解析出命令`}]}}}),(error:any)=>error.reason==='live_replay');
});

for (const [name, skipped, make] of [
  ['regression-scope', 'skipped_to', () => regressionScope({ product: 'synthetic', earlier: 'Earlier', later: 'Later', changed: [], removed: [], inScope: [], outOfScope: [], caseCommandsUnplaced: 4 })],
  ['maintenance-sweep', 'skipped_from', () => maintenanceSweep({ product: 'synthetic', earlier: 'Earlier', later: 'Later', cases: [], caseCommandsUnplaced: 4 })],
] as const) test(`${name} compares the count of unplaced cases, and only a whole view proves one`, () => {
  const check = (note: Row) => make().check(noted([], note)).find((c) => c.name === '分面未归位数与独立抽取相符')!;
  assert.deepEqual([check({ unplaced: 4 }).ok, check({ unplaced: 4 }).actual, check({ unplaced: 7 }).ok], [true, '4', false]);
  for (const note of [{ unplaced: 4, [skipped]: 1 }, { unplaced: 4, unknown_entries: 2 }, { unplaced: undefined }]) assert.deepEqual([check(note).ok, check(note).actual], [false, '输入不全']);
});

test('a quality-board item-2 gold binds only the 1.0.1 facets slot (placement waits for the gold that asks for it)', async () => {
  const { default: qualityBoard } = await import('./quality-board.ts');
  const scenario = qualityBoard({ product: 'famx', build: 'Synthetic_10_7_Z' });
  const reply = (await scenario.respond(turn(0))) as Array<{ tool?: string; input?: { inputs?: Record<string, unknown> } }>;
  const start = reply.find((r) => r.tool === 'mcp__hub__start_run');
  assert.ok(start !== undefined);
  assert.deepEqual(Object.keys(start.input!.inputs ?? {}).sort(), ['facets'], 'no placement before items 3 and 4 are published');
  const withTypes = qualityBoard({ product: 'famx', build: 'Synthetic_10_7_Z', types: true });
  const reply2 = (await withTypes.respond(turn(0))) as Array<{ tool?: string; input?: { inputs?: Record<string, unknown> } }>;
  const start2 = reply2.find((r) => r.tool === 'mcp__hub__start_run');
  assert.deepEqual(Object.keys(start2!.input!.inputs ?? {}).sort(), ['facets', 'placement']);
});

test('when placement is bound the count of unplaced cases is always checked, gold number or not', () => {
  const check = (gold: Partial<BoardGold>, totals: Row) => qualityBoard({ product: 'famx', build: 'Rel_FAMX_10_6_1_57', ...gold }).check(boardTurns({ totals })).find((c) => c.name.includes('未归位'));
  assert.equal(check({}, {}), undefined);
  assert.equal(check({ types: true }, { placement: { unplaced: 2 } })?.ok, true);
  assert.equal(check({ types: true }, {})?.ok, false, 'a count that is not given is a mismatch, not a skip');
  for (const unplaced of [3, 4]) assert.equal(check({ unplaced: 4 }, { placement: { unplaced } })?.ok, unplaced === 4);
});

test('a gold with placement but no types still binds both facets and placement (board.ts --placement, the 1.1.0 slot)', async () => {
  const { default: qualityBoard } = await import('./quality-board.ts');
  const scenario = qualityBoard({ product: 'famx', build: 'Synthetic_10_7_Z', placement: true, unplaced: 0 });
  const reply = (await scenario.respond(turn(0))) as Array<{ tool?: string; input?: { inputs?: Record<string, unknown> } }>;
  const start = reply.find((r) => r.tool === 'mcp__hub__start_run');
  assert.ok(start !== undefined);
  assert.deepEqual(Object.keys(start.input!.inputs ?? {}).sort(), ['facets', 'placement'], 'quality-board 1.1.0 requires the placement slot');
});

test('the tag coverage of a group is compared with the gold, and a partial one proves nothing', () => {
  const counts = { cases: 20, missing: 1, vague: 1, negative: 1 }, missing = ['兼容性测试', '压力测试'];
  const scenario = qualityBoard({ product: 'famx', build: 'Rel_FAMX_10_6_1_57', types: true, unplaced: 1, totals: counts, groups: [{ label: '10.6/SSL', ...counts, coverage: { present: [], missing, untagged: 3 } }] });
  const check = (coverage: Row) => scenario.check(boardTurns({ groups: { '10.6/SSL': { ...figures(counts), coverage: { missing: [...missing].reverse(), untagged: 3, partial: false, ...coverage } } } })).find((c) => c.name === '#1 分组指标一致')!;
  assert.equal(check({}).ok, true);
  for (const coverage of [{ untagged: 2 }, { untagged: null }, { missing: ['压力测试'] }, { partial: true }]) assert.equal(check(coverage).ok, false, JSON.stringify(coverage));
});
