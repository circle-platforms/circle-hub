import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confirmationStatus, confirmationChip, taskChip, type StatView } from './status.ts';

const stat = (phase: StatView['phase'], disposition?: StatView['disposition'], { pending = 0, confirmed = true, verdict = 'pass' as const }: { pending?: number; confirmed?: boolean; verdict?: StatView['summary']['verdict'] } = {}): StatView => ({
  phase,
  ...(disposition === undefined ? {} : { disposition }),
  pending,
  summary: { verdict, counts: { none: 0, pass: 0, inconc: 0, fail: 0, error: 0 }, confirmed, unconfirmed_judgments: confirmed ? 0 : 1 },
});

test('run-page confirmation status uses only 未确认 / 已确认 / 未知', () => {
  assert.equal(confirmationStatus(null), '未知');
  assert.equal(confirmationStatus(stat('awaiting')), '未知');
  assert.equal(confirmationStatus(stat('completed', 'pending')), '未知');
  assert.equal(confirmationStatus(stat('held', 'quarantined')), '未确认');
  assert.equal(confirmationStatus(stat('completed', 'accepted', { pending: 1 })), '未确认');
  assert.equal(confirmationStatus(stat('completed', 'accepted', { confirmed: false })), '未确认');
  assert.equal(confirmationStatus(stat('completed', 'accepted')), '已确认');
  assert.equal(confirmationStatus(stat('completed', 'rejected')), '已确认');
  assert.equal(confirmationStatus(stat('abandoned')), '已确认');
  assert.match(String(confirmationChip(null)), /未知/);
  assert.match(String(confirmationChip(null)), /结果暂不可用/);
  assert.match(String(taskChip(stat('completed', 'accepted'))), /已确认/);
  assert.doesNotMatch(String(taskChip(stat('completed', 'accepted'))), />已通过</);
});
