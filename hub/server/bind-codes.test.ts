// The bind codes of decision 226: the rules of the in-memory store, with an injected clock.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Principal } from '../records/api.ts';
import { BIND_CODE, BIND_CODE_FAILURE_WINDOW_MS, BIND_CODE_MAX_FAILURES, BIND_CODE_TTL_MS, BindCodes, bindCodesOf } from './bind-codes.ts';

const member = (id: string): Principal => ({ id, name: id, role: 'member' }) as unknown as Principal;
const clock = () => {
  let now = Date.parse('2026-12-07T00:00:00Z');
  return { now: () => new Date(now), advance: (ms: number) => void (now += ms) };
};
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

test('a code is six digits, shown to its member while it waits, and taken once', () => {
  const codes = new BindCodes();
  const issued = codes.issue(member('usr_a'))!;
  assert.match(issued.code, BIND_CODE);
  assert.deepEqual(codes.pending('usr_a'), issued);
  assert.equal(codes.take('sender-1', issued.code)?.id, 'usr_a');
  assert.equal(codes.pending('usr_a'), null);
  assert.equal(codes.take('sender-2', issued.code), null, 'a used code is gone');
});

test('taking a new code voids the earlier one', () => {
  const codes = new BindCodes();
  const first = codes.issue(member('usr_a'))!;
  const second = codes.issue(member('usr_a'))!;
  assert.equal(codes.take('sender-1', first.code === second.code ? wrong(second.code) : first.code), null);
  assert.equal(codes.take('sender-1', second.code)?.id, 'usr_a');
});

test('a code expires after its time', () => {
  const time = clock();
  const codes = new BindCodes({ now: time.now });
  const issued = codes.issue(member('usr_a'))!;
  assert.equal(issued.expires.getTime() - time.now().getTime(), BIND_CODE_TTL_MS);
  time.advance(BIND_CODE_TTL_MS);
  assert.equal(codes.pending('usr_a'), null);
  assert.equal(codes.take('sender-1', issued.code), null);
});

test('a sender with too many wrong codes is not checked until the window ends; other senders are', () => {
  const time = clock();
  const codes = new BindCodes({ now: time.now });
  const issued = codes.issue(member('usr_a'))!;
  for (let i = 0; i < BIND_CODE_MAX_FAILURES; i += 1) assert.equal(codes.take('sender-1', wrong(issued.code)), null);
  assert.equal(codes.take('sender-1', issued.code), null, 'locked: even the right code is not checked');
  assert.equal(codes.take('sender-2', issued.code)?.id, 'usr_a', 'another sender is not locked');
  time.advance(BIND_CODE_FAILURE_WINDOW_MS);
  const later = codes.issue(member('usr_b'))!;
  assert.equal(codes.take('sender-1', later.code)?.id, 'usr_b', 'the lock ends with the window');
});

test('one store per assembly', () => {
  const deps = {};
  assert.equal(bindCodesOf(deps), bindCodesOf(deps));
  assert.notEqual(bindCodesOf(deps), bindCodesOf({}));
});
