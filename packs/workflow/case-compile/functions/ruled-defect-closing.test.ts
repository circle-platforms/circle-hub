import assert from 'node:assert/strict';
import { test } from 'node:test';
import { caseAnomalyClassification, caseDisposition, CLOSING, closeFailed, closeUnrun, deliveryReport, unsuccessfulReport, type CaseOutcome, type DefectRuling, type Notes, type ReportInput } from './delivery.ts';
import { STOPS } from './stop-words.ts';
import { replyText } from '../tools/assemble-delivery.ts';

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
  const [ruled] = closeFailed([outcome()], given, { c1: 2 }, { c1: [SAID] }, undefined, undefined, undefined, new Map(), { c1: RULING }).cases;
  assert.deepEqual([ruled!.closing, ruled!.ruling, ruled!.rounds, ruled!.conflict, ruled!.pending], ['ruled_defect', RULING, 2, undefined, undefined]);
  const [other] = closeFailed([outcome()], notes(), { c1: 1 }, { c1: [SAID] }).cases;
  assert.deepEqual([other!.closing, other!.ruling], [undefined, undefined], 'an analysis that lays the failure on the device is no ruling');
  assert.equal(STOPS.defect_ruled, CLOSING.ruled_defect);
});

/** The sentence of the case. Behind it stands whose word its end is. */
const causeOf = (report: string): string => /^- 原因：(.*)（由您认定是设备缺陷）$/m.exec(report)![1]!;

test('the reports have one sentence for it: that of the analysis, unless it lays the failure elsewhere than the user, and that the user has ruled so, without his words', () => {
  const said = (given: Notes): string => {
    const [closed] = closeFailed([outcome()], given, { c1: 1 }, { c1: [SAID] }, undefined, undefined, undefined, new Map(), { c1: RULING }).cases, input = reportOf(closed!, given);
    assert.deepEqual([caseDisposition(closed!), caseAnomalyClassification(closed!, notes()).map((row) => row.attribution)], ['rejected', ['target_side']]);
    for (const report of [deliveryReport(input), unsuccessfulReport(input)]) assert.ok(!report.includes(WORDS) && !report.includes('没有经过人工确认') && report.split('由您认定是设备缺陷').length === 2, report);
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

test('beside other causes the case that the user has ruled on says so itself, and that nobody has confirmed the others stands once in a reply for all lists', () => {
  const other = outcome({ autoid: 'c2', closing: 'device_defect' }), third = outcome({ autoid: 'c3', closing: 'authoring_failure' }), ruled = outcome({ closing: 'ruled_defect', ruling: RULING }), given: Notes = { cases: { ...notes({ root_cause: '甲。' }).cases, c2: { judged: 'x', remedy: 'y', attribution: 'target_side', root_cause: '乙。' }, c3: { judged: 'x', remedy: 'y', attribution: 'producer_error', root_cause: '丙。' } } };
  const input = { ...reportOf(ruled, given), assembly: { cases: [ruled, other, third], pass: null, unsuccessful: null, totals: { cases: 3, accepted: 0, failed: 3, unsettled: 0, unrun: 0 } } };
  const report = deliveryReport(input), reply = replyText('/out', ['delivery_report.md'], input.assembly.cases, input);
  assert.ok(report.includes('- 原因：甲。（由您认定是设备缺陷）\n') && report.includes('- 原因：乙。（没有经过人工确认）\n') && report.includes('| c3 | 标题未知 | 丙。 |\n\n这些原因没有经过人工确认。\n'), report);
  assert.ok(reply.includes('：甲。（由您认定是设备缺陷）\n') && reply.includes('- c3 标题未知：丙。\n\n其他用例的原因没有经过人工确认。\n') && reply.split('没有经过人工确认').length === 2, reply);
});
