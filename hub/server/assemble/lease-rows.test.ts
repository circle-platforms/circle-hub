import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leaseRowsHeld } from './lease-rows.ts';

const AT = new Date('2026-11-29T03:00:00.000Z');
const row = (key: string, run: string, released = false, expires_at: string | null = null) => ({ key, run, released, expires_at });

test('a booking stands while one of its rows is held, unreleased and unexpired, by the run that held it', () => {
  const booked = [{ key: 'bed/demo/a', run: 'run_booking' }, { key: 'bed/demo/b', run: 'run_booking' }];
  assert.equal(leaseRowsHeld([row('bed/demo/a', 'run_booking'), row('bed/demo/b', 'run_booking')], booked, AT), true);
  assert.equal(leaseRowsHeld([row('bed/demo/a', 'run_booking', true), row('bed/demo/b', 'run_booking')], booked, AT), true, 'one device is enough');
  assert.equal(leaseRowsHeld([row('bed/demo/a', 'run_booking', false, '2026-11-29T03:00:01.000Z')], booked, AT), true, 'a lease with time left');
});

test('a booking is over when every row is released, expired, taken by another run, or gone', () => {
  const booked = [{ key: 'bed/demo/a', run: 'run_booking' }, { key: 'bed/demo/b', run: 'run_booking' }];
  assert.equal(leaseRowsHeld([row('bed/demo/a', 'run_booking', true), row('bed/demo/b', 'run_booking', true)], booked, AT), false);
  assert.equal(leaseRowsHeld([row('bed/demo/a', 'run_other'), row('bed/demo/b', 'run_other')], booked, AT), false, 'the environment was booked again by another run');
  assert.equal(leaseRowsHeld([row('bed/demo/a', 'run_booking', false, '2026-11-29T03:00:00.000Z')], booked, AT), false, 'expired at this instant');
  assert.equal(leaseRowsHeld([], booked, AT), false);
  assert.equal(leaseRowsHeld([row('bed/demo/a', 'run_booking')], [], AT), false, 'no rows of its own: nothing to hold');
});
