import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { closeFailed, deliveryReport, lastExecuted, readNotes, resultLine, type CaseNote, type CaseOutcome, type Dispatch, type ReportInput, type ScopeSummary } from './delivery.ts';
import { replyText } from '../tools/assemble-delivery.ts';

const FILES = ['case.xlsx', 'delivery_report.md', 'unsuccessful_cases.md', 'delivery.json'];
const passed = (autoid: string): CaseOutcome => ({ autoid, status: 'accepted', history: [{ ordinal: 1, run: 'first', job: 'first', verdict: 'pass' }] });
const thrice: CaseOutcome = { autoid: 'b', status: 'failed', closing: 'authoring_failure', rounds: 3, history: [1, 2, 3].map((ordinal) => ({ ordinal, run: `run-${ordinal}`, job: 'job', verdict: 'fail' })) };
function input(cases: CaseOutcome[], notes: Record<string, CaseNote> = {}, scope?: ScopeSummary): ReportInput {
  const count = (status: CaseOutcome['status']) => cases.filter((outcome) => outcome.status === status).length;
  return {
    name: 'synthetic', generatedAt: '2026-11-21 09:00', build: null, notes: { cases: notes }, excluded: [], logs: {},
    originals: { a: { title: '合成甲', lines: [] }, b: { title: '合成乙', lines: [] }, c: { title: '合成丙', lines: [] } },
    assembly: { cases, pass: null, unsuccessful: null, totals: { cases: cases.length, accepted: count('accepted'), failed: count('failed'), unsettled: count('unsettled'), unrun: count('unrun') } },
    files: { pass: count('accepted') ? { sha256: 'a'.repeat(64) } : null, unsuccessful: null },
    ...(scope ? { scope } : {}),
  };
}
const reply = (cases: CaseOutcome[], notes?: Record<string, CaseNote>, files = FILES, scope?: ScopeSummary): string[] => { const given = input(cases, notes, scope); return replyText('/out', files, cases, given).split('\n'); };

test('every case succeeded: the reply is the result, the workbook and the report', () => {
  assert.deepEqual(reply([passed('a'), passed('c')]), ['测试脑图共 2 条测试用例：生成成功 2 条，失败 0 条。', `自动化用例 Excel：${join('/out', 'case.xlsx')}`, `交付报告：${join('/out', 'delivery_report.md')}`]);
});

test('a case that did not succeed has one line: what happened and why, the model\'s sentence of the cause named as the model\'s', () => {
  const lines = reply([passed('a'), thrice], { b: { judged: '合成的长说明：第一轮怎样，第二轮怎样，第三轮怎样', remedy: '合成下一步', cause: '设备拒绝了作者写的名字' } }, [...FILES, 'unsuccessful_cases.xlsx']);
  assert.deepEqual(lines, [
    '测试脑图共 2 条测试用例：生成成功 1 条，失败 1 条。',
    `自动化用例 Excel：${join('/out', 'case.xlsx')}`,
    '',
    '失败的 1 条：',
    '- 测试用例 b 合成乙：测试执行 3 次、写过 3 版自动化用例，都未通过。原因（模型的分析）：设备拒绝了作者写的名字。',
    '',
    `失败用例的详细说明：${join('/out', 'unsuccessful_cases.md')}`,
    `失败用例的 Excel（未经测试执行）：${join('/out', 'unsuccessful_cases.xlsx')}`,
    `交付报告：${join('/out', 'delivery_report.md')}`,
  ]);
  const long = '合成说明'.repeat(60);
  const fallen = reply([passed('a'), thrice], { b: { judged: long, remedy: '合成下一步' } })[4];
  assert.equal(fallen, `- 测试用例 b 合成乙：测试执行 3 次、写过 3 版自动化用例，都未通过。原因（模型的分析）：${long.slice(0, 160)}…。`);
  assert.match(reply([passed('a'), thrice], { b: { judged: '尚未提供模型说明', remedy: '尚未提供模型建议', absent: true } })[4], /都未通过。原因：还没查清。$/);
});

test('a case the compile has left out: its rounds that ended without a run count with the versions that ran, and nothing says that the case can still be written', () => {
  const told = (runs: number, left?: { device_rounds?: number; audit_rounds?: number; unwritten_rounds?: number }, versions = runs): string => {
    const notes = { b: { judged: '合成说明', remedy: '合成下一步' } }, outcome: CaseOutcome = { autoid: 'b', status: 'failed', history: thrice.history.slice(0, runs) };
    const { cases } = closeFailed([outcome], { cases: notes }, { b: versions }, {}, {}, undefined, undefined, undefined, left === undefined ? undefined : new Map([['b', left]]));
    return reply([passed('a'), ...cases], notes)[4]!;
  };
  assert.equal(told(2, { audit_rounds: 1 }), '- 测试用例 b 合成乙：测试执行 2 次，都未通过；另有 1 轮写好的自动化用例没有通过独立审核，没有测试执行。原因（模型的分析）：合成说明。');
  assert.equal(told(1, { audit_rounds: 1, unwritten_rounds: 1 }), '- 测试用例 b 合成乙：测试执行 1 次，都未通过；另有 1 轮写好的自动化用例没有通过独立审核，没有测试执行；另有 1 轮没有写出新的自动化用例，没有测试执行。原因（模型的分析）：合成说明。');
  assert.equal(told(3, {}), '- 测试用例 b 合成乙：测试执行 3 次、写过 3 版自动化用例，都未通过。原因（模型的分析）：合成说明。');
  assert.equal(told(3, { device_rounds: 3 }, 2), '- 测试用例 b 合成乙：测试执行 3 次、写过 2 版自动化用例，都未通过。原因（模型的分析）：合成说明。', 'a plan that ran once more as it was used up a round too');
  assert.match(told(1, { audit_rounds: 1 }), /尚不能交付。.*缺少：已记录 1 份不同内容的验证尚未通过，缺少可验证的原因归属。模型自报的/);
  assert.match(told(1), /该条仍可在最多 3 份内容的既有预算内继续编写/, 'without a state nobody has said that it is left out');
});

test('nothing succeeded: the reply says there is no workbook', () => {
  const lines = reply([thrice], { b: { judged: '合成说明', remedy: '合成下一步' } }, ['delivery_report.md', 'unsuccessful_cases.md', 'delivery.json']);
  assert.deepEqual(lines.slice(0, 2), ['测试脑图共 1 条测试用例：生成成功 0 条，失败 1 条。', '没有生成成功的用例，没有自动化用例 Excel。']);
});

test('a compile of part of the mind map counts the whole document and the part', () => {
  const scope: ScopeSummary = { words: '只编译合成甲', cases: ['a'], outOfScope: [{ autoid: 'b', title: '合成乙' }, { autoid: 'c', title: '合成丙' }], totalCases: 3 };
  assert.equal(resultLine(input([passed('a')], {}, scope)), '测试脑图共 3 条测试用例，本次范围 1 条：生成成功 1 条，失败 0 条；其余 2 条不在本次范围内。');
  assert.equal(reply([passed('a')], {}, FILES, scope)[0], '测试脑图共 3 条测试用例，本次范围 1 条：生成成功 1 条，失败 0 条；其余 2 条不在本次范围内。');
});

// Decision 260: the cause is not held to a length (a conclusion was refused for a sentence of more than 200 characters and the whole
// analysis made again); it is shown on one line, so a line break in it is written as a space.
test('the cause is kept as it was written, on one line', () => {
  const note = (cause: string) => ({ cases: { b: { judged: '合成说明', remedy: '合成下一步', cause } } });
  assert.equal(readNotes(note('设备拒绝了作者写的名字'), ['b']).cases.b.cause, '设备拒绝了作者写的名字');
  assert.equal(readNotes(note('第一行\n第二行'), ['b']).cases.b.cause, '第一行 第二行');
  assert.equal(readNotes(note('字'.repeat(201)), ['b']).cases.b.cause, '字'.repeat(201));
  assert.equal(readNotes({ cases: { b: { judged: '合成说明', remedy: '合成下一步' } } }, ['b']).cases.b.cause, undefined);
});

test('a case of a managed run that did not pass is delivered with the workbook it was executed in last, and the report says which file has it and how many cases never ran', () => {
  const ran = (run: string, ...rows: Array<[item: string, verdict: string]>): Dispatch => ({ run, job: 'job-' + run, plan_run: 'plan-' + run, sha256: 'd'.repeat(64), items: rows.map(([item]) => item), rows: rows.map(([item, verdict]) => ({ item, verdict, ...(verdict === 'none' ? { not_executed: { aborted_at: 'a', aborted_title: null } } : {}) })) as Dispatch['rows'] });
  // b was in the second workbook too, which was cut off before its turn.
  const books = lastExecuted(['b', 'c', 'd', 'e'], [ran('r1', ['a', 'pass'], ['b', 'fail'], ['e', 'inconc']), ran('r2', ['c', 'fail'], ['b', 'none'])]);
  assert.deepEqual(books.map((book) => [book.file, book.plan_run, book.items]), [['unsuccessful-1.xlsx', 'plan-r1', ['b', 'e']], ['unsuccessful-2.xlsx', 'plan-r2', ['c']]]);
  const given = input([passed('a'), thrice], { b: { judged: '合成说明', remedy: '合成下一步' } }), failed: ReportInput = { ...given, files: { ...given.files, executed: books }, assembly: { ...given.assembly, unsuccessful: { items: ['b', 'c', 'd', 'e'], sources: {} } } };
  assert.match(deliveryReport(failed), /各附最后一次测试执行用的自动化用例 Excel，内容和执行时一样：unsuccessful-1\.xlsx（测试用例 b、e）、unsuccessful-2\.xlsx（测试用例 c）。另有 1 条没有执行过，没有 Excel。/);
  assert.match(deliveryReport(given), /没有其他自动化用例 Excel。/);
  assert.deepEqual(replyText('/out', [...FILES, 'unsuccessful-1.xlsx', 'unsuccessful-2.xlsx'], [passed('a'), thrice], failed).split('\n').filter((line) => line.startsWith('失败用例的 Excel')), [1, 2].map((n) => `失败用例的 Excel（最后一次测试执行用的）：${join('/out', `unsuccessful-${n}.xlsx`)}`));
});
