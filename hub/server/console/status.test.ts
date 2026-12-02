import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resultLabel, taskChip, type StatView } from './status.ts';

const stat = (phase: StatView['phase'], disposition?: StatView['disposition'], { pending = 0, confirmed = true, verdict = 'pass' as const }: { pending?: number; confirmed?: boolean; verdict?: StatView['summary']['verdict'] } = {}): StatView => ({
  phase,
  ...(disposition === undefined ? {} : { disposition }),
  pending,
  summary: { verdict, counts: { none: 0, pass: 0, inconc: 0, fail: 0, error: 0 }, confirmed, unconfirmed_judgments: confirmed ? 0 : 1 },
});

test('a task result has one label for each case, in the words of the run phase and the delivery disposition', () => {
  assert.deepEqual(resultLabel(null), { text: '结果暂不可用', tone: 'unknown' });
  assert.deepEqual(resultLabel(stat('awaiting')), { text: '等待提交中', tone: 'judgment' });
  assert.deepEqual(resultLabel(stat('abandoned')), { text: '已放弃', tone: 'unchecked' });
  assert.deepEqual(resultLabel(stat('held', 'quarantined')), { text: '派发结果未确认', tone: 'unknown' });
  assert.deepEqual(resultLabel(stat('completed', 'pending')), { text: '未完成', tone: 'unchecked' });
  assert.deepEqual(resultLabel(stat('completed', 'rejected')), { text: '已拒收', tone: 'fail' });
  assert.deepEqual(resultLabel(stat('completed', 'accepted')), { text: '已交付', tone: 'pass' });
  // Delivered with requirements still undecided, or with a judgment nothing confirmed yet: delivered all the same, never shown as passed.
  assert.deepEqual(resultLabel(stat('completed', 'accepted', { pending: 1 })), { text: '已交付', tone: 'incomplete' });
  assert.deepEqual(resultLabel(stat('completed', 'accepted', { confirmed: false })), { text: '已交付', tone: 'incomplete' });
  assert.match(String(taskChip(null)), /结果暂不可用/);
  assert.match(String(taskChip(stat('completed', 'accepted'))), /title="已完成 · 已交付"/);
  // No label says only that something is unconfirmed without saying what.
  for (const view of [null, stat('awaiting'), stat('held', 'quarantined'), stat('completed', 'accepted', { confirmed: false }), stat('completed', 'pending')]) assert.doesNotMatch(String(taskChip(view)), />(?:未确认|已确认|未知)</);
});
