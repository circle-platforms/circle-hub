import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditNotes, auditWordsOf, deliveryReport, REPORT_FILES, type CaseOutcome, type ReportInput } from './delivery.ts';

// The shape of the verdicts of 2026-12-24: five released plans checked one of the two things an expected result named, and each verdict said so for people. Nobody was told.
const WORDS = '计划放行：没有找到反例。预期结果里“计入合成统计”的数值没有检查读取。';
const byAudit = { n: 'a1', verdict: 'preserved', step_indices: [1], rationale: '合成理由' }, byJudge = { ...byAudit, model_judgment: { model_version: 'synthetic' } };
const planned = (item: string, fidelity?: Record<string, unknown>) => ({ item, slots: { plan: [{ data: fidelity === undefined ? {} : { fidelity: { brief_sha256: 'a'.repeat(64), ...fidelity } } }] } });

test('the words on a plan are those of the model that audited it, as the plan carries them; the text beside the answers of a judge is the program\'s and none of them', () => {
  const submission = { items: [planned('audited', { steps: [byAudit], disclosure: ` ${WORDS}\n` }), planned('judged', { steps: [byJudge], disclosure: '保持步骤：a1' }), planned('blank', { steps: [byAudit], disclosure: ' ' }), planned('without')] };
  assert.deepEqual(['audited', 'judged', 'blank', 'without', 'absent'].map((id) => auditWordsOf(submission, id)), [WORDS, null, null, null, null]);
});

const outcome = (autoid: string, status: CaseOutcome['status']): CaseOutcome => ({ autoid, status, history: [{ ordinal: 1, run: 'first', job: 'first', verdict: status === 'accepted' ? 'pass' : 'fail' }] });
const input = (cases: CaseOutcome[], auditWords?: Record<string, string>) => {
  const passed = cases.filter((one) => one.status === 'accepted').map((one) => one.autoid);
  return { name: 'synthetic', generatedAt: 'synthetic', build: null, assembly: { cases, totals: { cases: cases.length, accepted: passed.length }, pass: passed.length ? { items: passed } : null, unsuccessful: null }, notes: { cases: Object.fromEntries(cases.filter((one) => one.status !== 'accepted').map((one) => [one.autoid, { judged: '合成说明', remedy: '合成下一步' }])) },
    originals: Object.fromEntries(cases.map((one) => [one.autoid, { title: `合成用例 ${one.autoid}`, lines: [] }])), excluded: [], files: { pass: passed.length ? { sha256: 'a'.repeat(64) } : null, unsuccessful: null }, logs: {}, ...(auditWords ? { auditWords } : {}) } as unknown as ReportInput;
};

test('audit_notes.md has an entry for each delivered case, with its number, its title and the words on it without references; a case with none is told apart, and one that did not pass has no entry', () => {
  const notes = auditNotes(input([outcome('1', 'accepted'), outcome('2', 'failed'), outcome('3', 'accepted')], { 1: `${WORDS}依据 tree:${'b'.repeat(64)}/manual/names@${'c'.repeat(64)}。`, 2: '不该出现的话' }));
  const entries = notes.split('\n## ').slice(1);
  assert.deepEqual(entries.map((entry) => entry.split('\n')[0]), ['测试用例 1 合成用例 1', '测试用例 3 合成用例 3']);
  assert.ok(entries[0]!.includes(WORDS) && !/tree:|[a-f0-9]{64}/.test(notes), notes);
  assert.ok(!entries[1]!.includes(WORDS) && entries[1]!.split('\n').slice(1).join('').trim() !== '', 'that there are none is said: ' + entries[1]);
  assert.ok(!notes.includes('不该出现的话'));
});

test('the report names the file once at its head where a case was delivered, and only among the files where none was', () => {
  const naming = (cases: CaseOutcome[]) => deliveryReport(input(cases)).split('\n').filter((line) => line.includes(REPORT_FILES.audit));
  assert.deepEqual([naming([outcome('1', 'accepted')]).length, naming([outcome('2', 'failed')]).length], [2, 1]);
  const report = deliveryReport(input([outcome('1', 'accepted'), outcome('2', 'failed')]));
  assert.ok(report.indexOf(REPORT_FILES.audit) < report.indexOf('\n## '), report);
});
