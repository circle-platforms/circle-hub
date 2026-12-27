// Tests of the traceability scenario on synthetic answers: each defect's linked cases, its status in the defect system and
// the counts are compared with the gold by the claims of the stored result, and an unknown never passes.
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { resultPieces, shownIn, type Row } from '../lib/answer.ts';
import type { Check } from '../lib/report.ts';
import type { Turn } from '../scripted-model.ts';
import { runTexts, turnsOf, type StoredItem } from '../testing/hub-answer.ts';
import traceability, { type TraceGold } from './traceability.ts';

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12);
const unknown = [{ layer: 'static', verdict: 'inconc', reason: 'missing_input', missing: '合成缺失事实 7402', exit: { action: 'request' } }];
/** One defect as the result states it; without a case the pack comes to no verdict. */
const defect = (bug: string, cases: string[], data: Row = {}): StoredItem => ({
  item: bug,
  claims: { traced: [{ ...(cases.length > 0 ? { verdict: 'pass' } : { verdict: 'inconc', reason: 'missing_input' }), data: { bug, systems: [], case_count: cases.length, cases: cases.map((id) => ({ document: id.split(':')[0], case: id.split(':')[1], title: '会话检查' })), ...data } }] },
  ...(cases.length > 0 ? {} : { layers: unknown }),
});
const countsOf = (data: Row) => ({ counts: [{ verdict: 'pass', data: { closed_defects: 1, closed_traced: 1, closed_untraced: 0, status_unknown: 0, ...data } }] });
const checksOf = (gold: TraceGold, stored: StoredItem[], counts: Row = {}): Check[] => traceability(gold).check(turnsOf(runTexts({ stored, whole: countsOf(counts) })));
const named = (checks: Check[], bug: string, part: string): Check => checks.find((c) => c.name.includes(hash(bug)) && c.name.includes(part))!;

describe('traceability scenario checks', () => {
  const gold: TraceGold = {
    product: 'famx',
    build: 'Rel_FAMX_10_6_1_57',
    defects: [
      { bug: '7300', closed: true, status: 'fixed', cases: [{ id: '9001:c-1', title: '会话检查' }, { id: '9001:c-2', title: '证书查看' }] },
      { bug: '7402', status: 'known', cases: [] },
    ],
  };
  const untraced = defect('7402', []);

  test('the linked cases of a defect are compared one by one, and a defect without a case stays unfinished', () => {
    const checks = checksOf(gold, [defect('7300', ['9001:c-1', '9001:c-2']), untraced]);
    assert.equal(named(checks, '7300', '列出的用例').ok, true);
    const open = named(checks, '7402', '没有用例');
    assert.ok(!open.ok && open.actual.includes('未知'));
    const ended = checks.find((c) => c.name === '检查不能以未知结束')!;
    assert.match(ended.actual, /未知 1 项；原因：missing_input；下一步动作：request（1 项）/);
    assert.doesNotMatch(JSON.stringify(checks), /7300|7402|9001|会话检查/);
  });

  for (const [name, stored, actual] of [
    ['a case that is not in the gold', defect('7300', ['9001:wrong', '9001:c-2']), /不属于独立依据的用例 1 个/],
    ['a case that is missing', defect('7300', ['9001:c-1']), /用例数不一致（报告 1 个，独立依据 2 个）/],
    ['a case that is listed twice', defect('7300', ['9001:c-1', '9001:c-1']), /没有列出独立依据里的用例 1 个/],
    ['a defect that is not in the result', defect('73001', ['9001:c-1', '9001:c-2']), /条目未出现/],
  ] as const) test(`fails on ${name}`, () => {
    const check = named(checksOf(gold, [stored, untraced]), '7300', '列出的用例');
    assert.equal(check.ok, false);
    assert.match(check.actual, actual);
  });

  test('the right cases of a finding or of an open claim are no traced defect', () => {
    for (const statement of [{ verdict: 'fail', code: 'traceability.status_conflict' }, { verdict: 'inconc', reason: 'missing_input' }]) {
      const row = defect('7300', ['9001:c-1', '9001:c-2']);
      Object.assign(row.claims.traced![0]!, statement);
      assert.equal(named(checksOf(gold, [row, untraced]), '7300', '列出的用例').ok, false);
    }
  });

  test('an untraced defect that the Hub gives cases for is not reported as unknown', () => {
    assert.doesNotMatch(named(checksOf(gold, [defect('7300', ['9001:c-1', '9001:c-2']), defect('7402', ['9001:c-3'])]), '7402', '没有用例').actual, /仍未知/);
  });

  test('the same number in two systems is matched by its system', () => {
    const twice: TraceGold = { ...gold, defects: [{ ...gold.defects[0]!, system: 'plm' }] };
    const stored = [defect('7300', ['9001:c-9'], { systems: ['bugzilla'] }), defect('7300', ['9001:c-1', '9001:c-2'], { systems: ['plm'] })];
    assert.equal(named(checksOf(twice, stored), '7300', '列出的用例').ok, true);
    assert.equal(named(checksOf(twice, stored.slice(0, 1)), '7300', '列出的用例').actual, '条目未出现');
  });

  test('defect system status and closed counts are compared with the gold', () => {
    const states: TraceGold = {
      ...gold,
      defects: [{ ...gold.defects[0]!, system: 'plm', defect_system_status: 'closed' }, { bug: '7402', status: 'known', system: 'plm', defect_system_status: null, closed: false, cases: [] }, { bug: '7403', status: 'known', system: 'bugzilla', defect_system_status: null, closed: false, cases: [] }],
      closed_defects: 1, closed_traced: 1, closed_untraced: 0, status_unknown: 1,
    };
    const stored = (status: string): StoredItem[] => [
      defect('7300', ['9001:c-1', '9001:c-2'], { systems: ['plm'], defect_system_status: status }), defect('7402', [], { systems: ['plm'], defect_system_status: null }),
      defect('7403', [], { systems: ['bugzilla'], defect_system_status: null, defect_system_unread: { system: 'bugzilla', reason: 'system_not_connected' } }),
    ];
    const checks = checksOf(states, stored('closed'), { status_unknown: 1 });
    assert.deepEqual(['7300', '7402', '7403'].map((bug) => named(checks, bug, '缺陷系统状态').ok), [true, false, true]);
    const count = (rows: Check[], part: string) => rows.find((c) => c.name.includes(part))!.ok;
    assert.equal(count(checks, '已关闭缺陷统计'), true);
    assert.equal(count(checks, '缺陷系统状态未知统计'), false, 'an unknown status is unfinished even where the counts agree');
    const wrong = checksOf({ ...states, status_unknown: 0 }, stored('resolved'), { closed_defects: 0, closed_traced: 0, status_unknown: 1 });
    assert.equal(named(wrong, '7300', '缺陷系统状态').ok, false);
    assert.deepEqual([count(wrong, '已关闭缺陷统计'), count(wrong, '缺陷系统状态未知统计')], [false, false]);
  });

  test('a complete build passes, and counts that contradict their view do not', () => {
    const complete: TraceGold = { ...gold, defects: gold.defects.slice(0, 1), closed_defects: 1, closed_traced: 1, closed_untraced: 0, status_unknown: 0 };
    const stored = [defect('7300', ['9001:c-1', '9001:c-2'])];
    assert.deepEqual(checksOf(complete, stored).filter((c) => !c.ok), []);
    const contradicted = traceability(complete).check(turnsOf(runTexts({ stored, whole: { counts: [{ ...countsOf({}).counts[0]!, verdict: 'fail', code: 'traceability.count_mismatch' }] } })));
    assert.equal(contradicted.find((c) => c.name.includes('已关闭缺陷统计'))?.ok, false);
  });

  test('a result that was not read is named and passes nothing', () => {
    const checks = traceability(gold).check(turnsOf(runTexts({ stored: [defect('7300', ['9001:c-1'])] }).slice(0, 1)));
    assert.equal(checks.find((c) => c.name === '结构化判定可用')?.ok, false);
    assert.ok(checks.filter((c) => c.name.startsWith('#')).every((c) => !c.ok));
  });
});

describe('traceability scenario respond flow', () => {
  const makeTurn = (index: number, texts: string[] = []): Turn => ({ index, system: null, messages: [], tools: [], toolResults: texts.map((text) => ({ id: 'r', text, isError: false })) });

  test('starts the run and reads each defect of the stored result', async () => {
    const scenario = traceability({ product: 'famx', build: 'Rel_FAMX_10_6_1_57', defects: [{ bug: '7300', status: 'fixed', cases: [] }] });
    const reply0 = await scenario.respond(makeTurn(0));
    assert.ok('tool' in reply0[0]! && reply0[0].tool === 'mcp__hub__start_run');
    const [started, ...read] = runTexts({ stored: [defect('7300', [])] });
    const reply1 = await scenario.respond(makeTurn(1, [started!]));
    assert.deepEqual(reply1, resultPieces(shownIn(turnsOf([started!])).started!).map((reference) => ({ tool: 'mcp__hub__get_nodes', input: { reference } })));
    assert.deepEqual(await scenario.respond(makeTurn(2, read)), [{ text: '矩阵完成。' }]);
  });
});

test('a gold with no closed status names rerunning trace.ts with --plm, not another build', () => {
  const checks = checksOf({ product: 'famx', build: 'Rel_FAMX_10_6_1_57', defects: [{ bug: '7300', status: 'fixed', cases: [{ id: '9001:c-1', title: '会话检查' }] }] }, [defect('7300', ['9001:c-1'])]);
  const positive = checks.find((c) => c.name === '已关闭且已追溯的缺陷至少 1 个');
  assert.ok(positive !== undefined && !positive.ok);
  assert.match(String(positive.actual), /重跑 trace\.ts，加 --plm --closed-statuses/);
  assert.ok(!String(positive.actual).includes('导出其他构建'));
});

test('a trace.ts gold made without --plm has no closed status anywhere and the scenario fails loudly on it', async () => {
  const { traceGold } = await import('../gold/trace.ts');
  const html = '<a href="?m=bug&f=view&id=910001">910001</a>';
  const gold = traceGold({ html, maps: [] }) as TraceGold;
  assert.equal(gold.closed_defects, undefined, 'joinGold never wrote an invented 0');
  assert.ok(gold.defects.every((d) => d.closed === undefined), 'no per-defect closed status either');
  const checks = checksOf({ product: 'famx', build: 'Rel_FAMX_10_6_1_57', defects: gold.defects }, [defect('910001', [])], { closed_defects: 0, closed_traced: 0 });
  const counts = checks.find((c) => c.name === '已关闭缺陷统计与独立依据一致');
  assert.ok(counts !== undefined && !counts.ok, 'the count comparison must not run against an invented 0');
  assert.match(String(counts.actual), /标准答案没有已关闭状态：重跑 trace\.ts，加 --plm --closed-statuses/);
});

test('the open work is counted for the owner with its reason and next step, without the defect', () => {
  const scenario = traceability({ product: 'famx', build: 'Rel_FAMX_10_6_1_7', closed_defects: 0, defects: [{ bug: '980001', status: 'fixed', cases: [] }] });
  scenario.check(turnsOf(runTexts({ stored: [defect('980001', [])], whole: countsOf({}) })));
  assert.ok(scenario.countLines?.some((line) => line.includes('原因') && line.includes('下一步')));
  assert.ok(!scenario.countLines?.join('').includes('980001'));
});
