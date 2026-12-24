import assert from 'node:assert/strict';
import { test } from 'node:test';
import { caseAnomalyClassification, caseConclusion, caseDisposition, CLOSING, closeFailed, closeUnrun, deliveryReport, unsuccessfulReport, type CaseOutcome, type DefectRuling, type Notes, type ReportInput } from './delivery.ts';
import { STOPS } from './stop-words.ts';

// The user has ruled that the failure of a case is a defect of the device. The case closes with that whatever its analysis says; the report has the cause, what the device said and the user's words.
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
  const [ruled] = closeFailed([outcome()], given, { c1: 2 }, {}, { c1: [SAID] }, undefined, undefined, undefined, new Map(), {}, { c1: RULING }).cases;
  assert.deepEqual([ruled!.closing, ruled!.ruling, ruled!.rounds, ruled!.conflict, ruled!.pending], ['ruled_defect', RULING, 2, undefined, undefined]);
  const [other] = closeFailed([outcome()], notes(), { c1: 1 }, {}, { c1: [SAID] }).cases;
  assert.deepEqual([other!.closing, other!.ruling], [undefined, undefined], 'an analysis that lays the failure on the device is no ruling');
  assert.equal(STOPS.defect_ruled, CLOSING.ruled_defect);
});

test('the report has the cause, the output of the device and the words of the user, and asks for nothing more', () => {
  const [closed] = closeFailed([outcome()], notes(), { c1: 1 }, {}, { c1: [SAID] }, undefined, undefined, undefined, new Map(), {}, { c1: RULING }).cases, input = reportOf(closed!, notes());
  assert.equal(caseConclusion(input, closed!), `测试用例 c1 合成标题：没有通过。原因：设备回的是 61，不是写进去的 60。设备输出“${SAID}”。没有再重新编写，是照您说的：“${WORDS}”。`);
  for (const report of [deliveryReport(input), unsuccessfulReport(input)]) assert.ok([WORDS, SAID, '设备回的是 61，不是写进去的 60'].every((text) => report.includes(text)), report);
  assert.deepEqual([caseDisposition(closed!), caseAnomalyClassification(closed!, notes()).map((row) => row.attribution)], ['rejected', ['target_side']]);
});

test('a case whose runs were all before the compile went on under a newer pack has what the device said then', () => {
  const without = notes({ evidence: undefined }), [closed] = closeUnrun([outcome({ status: 'unrun', history: [], ran_before: 3 })], {}, without, undefined, new Set(['c1']), {}, { c1: { ...RULING, output: SAID } }).cases, input = reportOf(closed!, without);
  assert.deepEqual([closed!.closing, closed!.unwritten, caseDisposition(closed!)], ['ruled_defect', undefined, 'quarantined']);
  assert.equal(caseConclusion(input, closed!), `测试用例 c1 合成标题：没有通过。原因：设备回的是 61，不是写进去的 60。设备输出“${SAID}”。没有再重新编写，是照您说的：“${WORDS}”。`);
  const report = unsuccessfulReport(input);
  assert.ok(report.includes('**证据，设备输出**，取自换编译包以前最后一次测试执行的记录。') && report.includes(SAID) && report.includes(WORDS), report);
});
