import assert from 'node:assert/strict';
import { test } from 'node:test';
import { historyPick } from './run-history.ts';

const row = (item: string, verdict: string) => [{ item, verdict }];

test('the list of earlier verifications goes back until each item and a pass of it are there, and no further than the latest where they already are', () => {
  // Three cases, each verified in a run of its own, three times over; newest first. The latest runs of b came to nothing and an earlier one passed.
  const takes = historyPick(3), kept: string[] = [];
  for (const [name, item, verdict] of [['c3', 'c', 'pass'], ['b3', 'b', 'inconc'], ['b2', 'b', 'inconc'], ['a3', 'a', 'fail'], ['c2', 'c', 'pass'], ['b1', 'b', 'pass'], ['a2', 'a', 'fail'], ['c1', 'c', 'fail']] as const) if (takes(row(item, verdict))) kept.push(name);
  assert.deepEqual(kept, ['c3', 'b3', 'b2', 'a3', 'b1'], 'a is not among the latest three, and the pass of b is older than they are');
  const whole = historyPick(2), all = [{ item: 'a', verdict: 'pass' }, { item: 'b', verdict: 'pass' }];
  assert.deepEqual([whole(all), whole(all), whole(all), whole([])], [true, true, false, false]);
});
