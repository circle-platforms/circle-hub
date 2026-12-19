// What a booking of an environment is, told from the rows of the leases: the rule itself, on rows as the Hub's lease view gives them. The
// member's side over a real Hub, with the runs of the booking workflow that hold the rows, is scenario 64 of the acceptance tests.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { bookingsOf, holdsDevice, type HeldRow } from './lease-bookings.ts';

const row = (key: string, run: string, since: string, user = 'usr_a'): HeldRow => ({ key, run, since, user });

describe('a booking of an environment is what holds its devices', () => {
  test('a device key of the environment holds it; an address of its segments, a key of another environment and a longer key do not', () => {
    assert.equal(holdsDevice('bed/bed-a/dut0', 'bed-a'), true);
    assert.equal(holdsDevice('bed/bed-a/ip', 'bed-a'), true, 'a device may be named ip: a key of three parts is a device');
    assert.equal(holdsDevice('bed/bed-a/ip/192.0.2.65', 'bed-a'), false);
    assert.equal(holdsDevice('bed/bed-ab/dut0', 'bed-a'), false);
    assert.equal(holdsDevice('bed/bed-a/dut0/more', 'bed-a'), false);
    assert.equal(holdsDevice('bed/bed-a', 'bed-a'), true, 'the environment\'s own key holds an environment that has no device to name');
  });

  test('the bookings are the runs that hold devices, earliest first, each since its earliest device; an older address is none of them', () => {
    const rows = [
      row('bed/bed-a/ip/192.0.2.65', 'run_address', '2026-12-02T00:00:00.000Z'),
      row('bed/bed-a/dut1', 'run_first', '2026-12-19T21:24:00.000Z'),
      row('bed/bed-a/dut0', 'run_first', '2026-12-19T21:25:00.000Z'),
      row('bed/bed-a/client0', 'run_second', '2026-12-19T22:00:00.000Z', 'usr_b'),
      row('bed/bed-b/dut0', 'run_other_bed', '2026-12-01T00:00:00.000Z'),
    ];
    assert.deepEqual(bookingsOf(rows, 'bed-a'), [
      { run: 'run_first', user: 'usr_a', since: '2026-12-19T21:24:00.000Z' },
      { run: 'run_second', user: 'usr_b', since: '2026-12-19T22:00:00.000Z' },
    ]);
    assert.deepEqual(bookingsOf([rows[0]!], 'bed-a'), [], 'an address alone is no booking, whoever holds it and however old it is');
    assert.deepEqual(bookingsOf(rows, 'bed-c'), []);
  });
});
