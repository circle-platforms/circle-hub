import assert from 'node:assert/strict';
import { test } from 'node:test';
import { caseAnomalyClassification, caseDisposition, CLOSING, closeFailed, closeUnrun, deliveryReport, unsuccessfulReport, type CaseOutcome, type DefectRuling, type Notes, type ReportInput } from './delivery.ts';
import { STOPS } from './stop-words.ts';

// The user has ruled that the failure of a case is a defect of the device. The case closes with that whatever its analysis says, and the report has the cause in one sentence.
const WORDS = '按 A 处理，整理原文报研发', SAID = 'synthetic device answers with 61', RULING: DefectRuling = { words: [WORDS] };
const outcome = (over: Partial<CaseOutcome> = {}): CaseOutcome => ({ autoid: 'c1', status: 'failed', history: [{ ordinal: 1, run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', job: 'j'.repeat(64), verdict: 'fail' }], ...over });
const notes = (over: Partial<Notes['cases'][string]> = {}): Notes => ({ cases: { c1: { judged: '设备回的是 61，不是写进去的 60', remedy: '合成的下一步', attribution: 'target_side', evidence: SAID, ...over } } });
const reportOf = (closed: CaseOutcome, given: Notes): ReportInput => ({
  name: 'synthetic', generatedAt: '2026-12-24 12:00', build: null,
  assembly: { cases: [closed], pass: null, unsuccessful: null, totals: { cases: 1, accepted: 0, failed: 1, unsettled: 0, unrun: 0 } },
  notes: given, originals: { c1: { title: '合成标题', lines: [] } }, excluded: [], files: { pass: null, unsuccessful: null }, logs: {},
});

test('a case that failed closes with the ruling of the user before anything its analysis names, and only where there is one', () => {
  const conflict = { author: '合成原句', manual: '合成手册', reference: 'tree:x' }, given = notes({ attribution: 'author_input', author_conflict: conflict });
  const [ruled] = closeFailed([outcome()], given, { c1: 2 }, {}, { c1: [SAID] }, undefined, undefined, undefined, new Map(), { c1: RULING }).cases;
  assert.deepEqual([ruled!.closing, ruled!.ruling, ruled!.rounds, ruled!.conflict, ruled!.pending], ['ruled_defect', RULING, 2, undefined, undefined]);
  const [other] = closeFailed([outcome()], notes(), { c1: 1 }, {}, { c1: [SAID] }).cases;
  assert.deepEqual([other!.closing, other!.ruling], [undefined, undefined], 'an analysis that lays the failure on the device is no ruling');
  assert.equal(STOPS.defect_ruled, CLOSING.ruled_defect);
});

const causeOf = (report: string): string => { const said = report.split('\n').find((line) => line.startsWith('| c1 |'))!.split(' | ')[2]!.replace(/ \|$/, '').split('您的决定：'); assert.deepEqual([said.length, said[1]], [2, WORDS]); return said[0]!; };

// A reader of 2026-12-25 found such a case under "这些原因没有经过人工确认。", and what the user had decided nowhere, although SKILL.md says that the report has it.
test('the reports have one sentence for it, that of the analysis, unless it lays the failure elsewhere than the user, and the words of the user behind it', () => {
  const said = (given: Notes): string => {
    const [closed] = closeFailed([outcome()], given, { c1: 1 }, {}, { c1: [SAID] }, undefined, undefined, undefined, new Map(), { c1: RULING }).cases, input = reportOf(closed!, given);
    assert.deepEqual([caseDisposition(closed!), caseAnomalyClassification(closed!, notes()).map((row) => row.attribution)], ['rejected', ['target_side']]);
    for (const report of [deliveryReport(input), unsuccessfulReport(input)]) assert.ok(!report.includes('没有经过人工确认') && report.includes(CLOSING.device_defect), report);
    assert.equal(causeOf(unsuccessfulReport(input)), causeOf(deliveryReport(input)));
    return causeOf(deliveryReport(input));
  };
  assert.equal(said(notes({ root_cause: '设备回的间隔比写进去的大 1。' })), '设备回的间隔比写进去的大 1。');
  assert.equal(said(notes({ attribution: 'producer_error', root_cause: '自动化用例读错了位置。' })), '设备的表现和预期不一致。');
  assert.equal(said(notes()), '设备的表现和预期不一致。', 'an analysis of an earlier version has no such sentence');
});

test('a case whose runs were all before the compile went on under a newer pack closes the same way', () => {
  const without = notes({ evidence: undefined, root_cause: '设备回的间隔比写进去的大 1。' }), [closed] = closeUnrun([outcome({ status: 'unrun', history: [], ran_before: 3, said_before: SAID })], {}, without, undefined, new Set(['c1']), { c1: RULING }).cases;
  assert.deepEqual([closed!.closing, closed!.unwritten, closed!.said_before, caseDisposition(closed!)], ['ruled_defect', undefined, SAID, 'quarantined']);
  assert.equal(causeOf(deliveryReport(reportOf(closed!, without))), '设备回的间隔比写进去的大 1。');
});
