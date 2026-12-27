import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { closeFailed, deliveryReport, lastExecuted, readNotes, countsOf, resultLine, type CaseNote, type CaseOutcome, type Dispatch, type ReportInput, type RowAudit, type ScopeSummary } from './delivery.ts';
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
  assert.deepEqual(reply([passed('a'), passed('c')]), ['测试脑图共 2 条测试用例：通过 2 条，没有通过 0 条。', `自动化用例 Excel：${join('/out', 'case.xlsx')}`, '2 条在同一次测试执行里全部通过。', `交付报告：${join('/out', 'delivery_report.md')}`]);
});

test('a case that did not pass has one line, its number, its title and the root cause, and that a model judged is said once below them', () => {
  const lines = reply([passed('a'), thrice], { b: { judged: '合成的长说明：第一轮怎样，第二轮怎样，第三轮怎样', remedy: '合成下一步', cause: '合成的经过', root_cause: '自动化用例没有打开合成协议。', attribution: 'producer_error' } }, [...FILES, 'unsuccessful_cases.xlsx']);
  assert.deepEqual(lines, [
    '测试脑图共 2 条测试用例：通过 1 条，模型未找到解决方案 1 条。',
    `自动化用例 Excel：${join('/out', 'case.xlsx')}`,
    '1 条在同一次测试执行里全部通过。',
    '',
    '模型未找到解决方案 1 条：',
    '- b 合成乙：自动化用例没有打开合成协议。',
    '',
    '这些原因没有经过人工确认。',
    `没有通过的用例的 Excel：${join('/out', 'unsuccessful_cases.xlsx')}`,
    `交付报告：${join('/out', 'delivery_report.md')}`,
  ]);
  const open = reply([passed('a'), thrice], { b: { judged: '尚未提供模型说明', remedy: '尚未提供模型建议', absent: true } });
  assert.equal(open[5], '- b 合成乙：原因还没有查明。');
  assert.ok(!open.join('\n').includes('模型的判断'), 'nobody has judged');
});

test('a case the compile has left out is closed when its rounds that ended without a run and the versions that ran use up its rounds, and waits as long as it can still be written', () => {
  const closed = (runs: number, left?: { device_rounds?: number; audit_rounds?: number; unwritten_rounds?: number }, versions = runs): CaseOutcome => {
    const notes = { b: { judged: '合成说明', remedy: '合成下一步' } }, outcome: CaseOutcome = { autoid: 'b', status: 'failed', history: thrice.history.slice(0, runs) };
    return closeFailed([outcome], { cases: notes }, { b: versions }, {}, undefined, undefined, undefined, left === undefined ? undefined : new Map([['b', left]])).cases[0]!;
  };
  for (const [one, why] of [[closed(2, { audit_rounds: 1 }), 'an audit'], [closed(1, { audit_rounds: 1, unwritten_rounds: 1 }), 'no plan'], [closed(3, {}), 'three versions'], [closed(3, { device_rounds: 3 }, 2), 'a plan that ran once more as it was']] as const) assert.deepEqual([one.closing, one.pending], ['authoring_failure', undefined], why);
  assert.deepEqual([closed(1, { audit_rounds: 1 }).pending, closed(1).pending], [['执行过 1 版自动化用例，都没有通过，原因还没有查明'], ['执行过 1 版自动化用例，都没有通过，原因还没有查明；一条用例最多写 3 版，还可以再写']], 'without a state nobody has said that it is left out');
});

test('nothing succeeded: the reply says there is no workbook', () => {
  const lines = reply([thrice], { b: { judged: '合成说明', remedy: '合成下一步' } }, ['delivery_report.md', 'unsuccessful_cases.md', 'delivery.json']);
  assert.deepEqual(lines.slice(0, 2), ['测试脑图共 1 条测试用例：通过 0 条，模型未找到解决方案 1 条。', '没有用例通过，所以没有自动化用例 Excel。']);
});

test('a compile of part of the mind map counts the whole document and the part', () => {
  const scope: ScopeSummary = { words: '只编译合成甲', cases: ['a'], outOfScope: [{ autoid: 'b', title: '合成乙' }, { autoid: 'c', title: '合成丙' }], totalCases: 3 };
  assert.equal(resultLine(input([passed('a')], {}, scope)), '测试脑图共 3 条测试用例，这次编译了其中 1 条：通过 1 条，没有通过 0 条。');
  // The cases without a number of their own are cases of the mind map too. Without the count of the run the sum of what is known stands for it.
  const of = (of_map: ReportInput['of_map'], within?: ScopeSummary): string => resultLine({ ...input([passed('a')], {}, within), ...(of_map ? { of_map } : {}) });
  assert.equal(of({ cases: 5, unnumbered: 3, repeated: { cases: 1, autoids: ['x'] } }), '测试脑图共 5 条测试用例，3 条没有用例编号，1 条的用例编号重复，这次编译了其中 1 条：通过 1 条，没有通过 0 条。');
  assert.equal(of({ unnumbered: 3 }, scope), '测试脑图共 6 条测试用例，3 条没有用例编号，这次编译了其中 1 条：通过 1 条，没有通过 0 条。');
  assert.deepEqual([of({ cases: 1 }), of({ cases: 9 })], ['测试脑图共 1 条测试用例：通过 1 条，没有通过 0 条。', '测试脑图共 9 条测试用例，这次编译了其中 1 条：通过 1 条，没有通过 0 条。']);
  assert.equal(of({ cases: 9, unnumbered: 3, not_automated: 5 }), '测试脑图共 9 条测试用例，3 条没有用例编号，5 条写明不自动化，这次编译了其中 1 条：通过 1 条，没有通过 0 条。');
  // Those that the user left out are among the cases of the report, and are counted in no other place.
  const left = resultLine({ ...input([passed('a'), { ...passed('b'), status: 'unrun', history: [] }]), excluded: ['b', 'other'], of_map: { cases: 4, unnumbered: 2 } });
  assert.equal(left, '测试脑图共 4 条测试用例，2 条没有用例编号，1 条您要求不编译，这次编译了其中 1 条：通过 1 条，没有通过 0 条。');
  assert.equal(resultLine({ ...input([passed('a'), { ...passed('b'), status: 'unrun', history: [] }]), excluded: ['b'] }), '测试脑图共 2 条测试用例，1 条您要求不编译，这次编译了其中 1 条：通过 1 条，没有通过 0 条。', 'also where every case has a number');
  assert.equal(countsOf({ ...input([passed('a'), { ...passed('b'), status: 'unrun', history: [] }]), excluded: ['b'] }), '通过 1 条，没有通过 0 条', 'the last line on the screen has the same counts');
  assert.equal(reply([passed('a')], {}, FILES, scope)[0], '测试脑图共 3 条测试用例，这次编译了其中 1 条：通过 1 条，没有通过 0 条。');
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

test('a case of a managed run that did not pass is delivered with the workbook of the last run in which it did not pass', () => {
  const ran = (run: string, ...rows: Array<[item: string, verdict: string]>): Dispatch => ({ run, job: 'job-' + run, plan_run: 'plan-' + run, sha256: 'd'.repeat(64), items: rows.map(([item]) => item), rows: rows.map(([item, verdict]) => ({ item, verdict, ...(verdict === 'none' ? { not_executed: { aborted_at: 'a', aborted_title: null } } : {}) })) as Dispatch['rows'] });
  // b was in the second workbook too, which was cut off before its turn, and c passed later with another plan than the one that failed. f passed in every run. The last run came to no verdict for b, and none of e ever did.
  const books = lastExecuted(['b', 'c', 'd', 'e', 'f'], [ran('r1', ['a', 'pass'], ['b', 'fail'], ['e', 'inconc']), ran('r2', ['c', 'fail'], ['b', 'none']), ran('r3', ['c', 'pass'], ['f', 'pass']), ran('r4', ['b', 'inconc'], ['e', 'inconc'])]);
  assert.deepEqual(books.map((book) => [book.file, book.plan_run, book.items]), [['unsuccessful-1.xlsx', 'plan-r1', ['b']], ['unsuccessful-2.xlsx', 'plan-r2', ['c']]]);
  // A pass in whose output the program found a line of failure is one in which the case did not pass.
  const marked: Dispatch = ran('r5', ['e', 'inconc']); marked.rows[0]!.audit = {} as RowAudit;
  assert.deepEqual(lastExecuted(['e'], [marked]).map((book) => book.items), [['e']]);
  const given = input([passed('a'), thrice], { b: { judged: '合成说明', remedy: '合成下一步' } }), failed: ReportInput = { ...given, files: { ...given.files, executed: books }, assembly: { ...given.assembly, unsuccessful: { items: ['b', 'c', 'd', 'e'], sources: {} } } };
  const names = ['unsuccessful-1.xlsx', 'unsuccessful-2.xlsx'], report = deliveryReport({ ...failed, artifacts: [...FILES, ...names] });
  assert.ok(report.includes('- unsuccessful-1.xlsx、unsuccessful-2.xlsx：没有通过的用例最后一次没有通过时用的文件（模型未找到解决方案 1 条）。'), report);
  assert.deepEqual(replyText('/out', [...FILES, ...names], [passed('a'), thrice], failed).split('\n').filter((line) => line.includes('最后一次没有通过时用的')), names.map((name) => `没有通过的用例最后一次没有通过时用的 Excel：${join('/out', name)}`));
});
