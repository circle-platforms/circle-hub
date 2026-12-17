import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resultLabel, taskChip, type StatView } from './status.ts';

const stat = (phase: StatView['phase'], disposition?: StatView['disposition'], { pending = 0, confirmed = true, verdict = 'pass' as const }: { pending?: number; confirmed?: boolean; verdict?: StatView['summary']['verdict'] } = {}): StatView => ({
  phase,
  ...(disposition === undefined ? {} : { disposition }),
  pending,
  summary: { verdict, counts: { none: 0, pass: 0, inconc: 0, fail: 0, error: 0 }, confirmed, unconfirmed_judgments: confirmed ? 0 : 1 },
});

test('the state of a task says how far it went, in the words of the run phase and the delivery disposition, and nothing of its result', () => {
  assert.deepEqual(resultLabel(null), { text: '结果暂不可用', tone: 'unknown' });
  assert.deepEqual(resultLabel(stat('awaiting')), { text: '进行中', tone: 'judgment' });
  assert.deepEqual(resultLabel(stat('abandoned')), { text: '已放弃', tone: 'unchecked' });
  assert.deepEqual(resultLabel(stat('held', 'quarantined')), { text: '派发结果未确认', tone: 'unknown' });
  assert.deepEqual(resultLabel(stat('completed', 'rejected')), { text: '已拒收', tone: 'fail' });
  // A delivery is one whatever came of its items: how many have a result, and which, stands on the task's own page.
  for (const view of [stat('completed', 'accepted'), stat('completed', 'accepted', { pending: 1 }), stat('completed', 'accepted', { confirmed: false }), stat('completed', 'pending')]) assert.deepEqual(resultLabel(view), { text: '已交付', tone: 'pass' });
  assert.match(String(taskChip(null)), /结果暂不可用/);
  for (const view of [null, stat('awaiting'), stat('held', 'quarantined'), stat('completed', 'accepted', { confirmed: false }), stat('completed', 'pending')]) assert.doesNotMatch(String(taskChip(view)), />(?:未确认|已确认|未知)</);
});
