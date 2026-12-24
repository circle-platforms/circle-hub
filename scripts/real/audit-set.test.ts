import assert from 'node:assert/strict';
import { test } from 'node:test';
import { due, outcome, reportLines, tally, type Audit, type Label, type Results } from './audit-set.ts';

const audit = (id: string, n: number, back: boolean, why = 'r'): Audit => ({ id, n, back, why, seconds: 60 });
const labels: Record<string, Label> = { f1: { group: '合成一', truth: 'fault' }, f2: { group: '合成一', truth: 'fault' }, s1: { group: '合成二', truth: 'sound' }, s2: { group: '合成二', truth: 'sound' }, d1: { group: '合成二', truth: 'disputed', why: '合成' } };

test('a plan goes back when two auditors refuse it, and one that releases it lets it go', () => {
  const audits = [audit('f1', 1, true), audit('f1', 2, true), audit('f2', 1, true), audit('f2', 2, false), audit('s1', 1, false), audit('s2', 1, true)];
  assert.deepEqual(['f1', 'f2', 's1', 's2', 'd1'].map((id) => outcome(audits, id)), ['back', 'released', 'released', 'open', 'open']);
  assert.equal(outcome([audit('s1', 3, true), audit('s1', 4, true)], 's1'), 'open', 'audits beyond the two decide nothing');
});

test('the second auditor of a refused plan comes first, and one of a released plan only where the share of single auditors is wanted', () => {
  const audits = [audit('f1', 1, true), audit('s1', 1, false), audit('f2', 1, true), audit('f2', 2, true)], ids = Object.keys(labels);
  assert.deepEqual(due(ids, audits, false), [{ id: 'f1', n: 2 }, { id: 's2', n: 1 }, { id: 'd1', n: 1 }]);
  assert.deepEqual(due(ids, audits, true), [{ id: 'f1', n: 2 }, { id: 's2', n: 1 }, { id: 'd1', n: 1 }, { id: 's1', n: 2 }]);
});

test('the report counts plans and single auditors, gives the words of the auditors where they and the label differ, and names what differs from another text', () => {
  const results = (audits: Audit[], pack: string): Results => ({ schema: 'audit-set-results@1', pack, core_sha256: '0'.repeat(64), commit: 'abc', model: 'synthetic-model', audits });
  const now = results([audit('f1', 1, true), audit('f1', 2, true), audit('f2', 1, false, '漏看的话'), audit('s1', 1, true, '误退的话'), audit('s1', 2, true, '也是误退'), audit('s2', 1, false), audit('d1', 1, true), audit('d1', 2, true)], 'case-fidelity@2');
  const before = results([audit('f1', 1, false), audit('f2', 1, false), audit('s1', 1, false), audit('s2', 1, false)], 'case-fidelity@1');
  assert.deepEqual(tally(labels, now.audits).map((row) => [row.group, row.truth, row.back, row.released, row.refused, row.audits]), [['合成一', 'fault', ['f1'], ['f2'], 2, 3], ['合成二', 'sound', ['s1'], ['s2'], 2, 3], ['合成二', 'disputed', ['d1'], [], 2, 2]]);
  const lines = reportLines(labels, now, before), said = lines.join('\n');
  assert.match(said, /有毛病的计划：退回 1 份，放行 1 份，没有判完 0 份。单个审核员退回 2\/3 次。/);
  assert.match(said, /没有毛病的计划：误退 1 份，放行 1 份，没有判完 0 份。单个审核员误退 2\/3 次。/);
  assert.match(said, /结果不同的 2 份：\n {2}f1（有毛病）：以前放行，现在退回\n {2}s1（没有毛病）：以前放行，现在退回/);
  for (const words of ['f2 第 1 位（放行）：漏看的话', 's1 第 1 位（退回）：误退的话', 's1 第 2 位（退回）：也是误退']) assert.ok(said.includes(words), words);
  assert.ok(!said.includes('d1 第'), 'a disputed label is no error of an auditor');
});
