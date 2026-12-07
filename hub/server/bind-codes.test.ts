// The bind codes of decision 230: the rules of the in-memory store, with an injected clock.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BIND_CODE, BIND_CODE_FAILURE_WINDOW_MS, BIND_CODE_MAX_FAILURES, BIND_CODE_TTL_MS, BindCodes, bindCodesOf } from './bind-codes.ts';

const sender = (subject: string) => ({ issuer: 'synthetic-issuer', subject });
const clock = () => {
  let now = Date.parse('2026-12-07T00:00:00Z');
  return { now: () => new Date(now), advance: (ms: number) => void (now += ms) };
};
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

test('a sender gets six digits, the same ones while they wait, and the code is taken once', () => {
  const codes = new BindCodes();
  const issued = codes.issue(sender('wo-a'))!;
  assert.match(issued.code, BIND_CODE);
  assert.deepEqual(codes.issue(sender('wo-a')), issued, 'the sender writes again and gets the same code');
  assert.deepEqual(codes.take('usr_a', issued.code), sender('wo-a'));
  assert.equal(codes.take('usr_b', issued.code), null, 'a used code is gone');
});

test('a code expires after its time; the sender then gets a new one', () => {
  const time = clock();
  const codes = new BindCodes({ now: time.now });
  const issued = codes.issue(sender('wo-a'))!;
  assert.equal(issued.expires.getTime() - time.now().getTime(), BIND_CODE_TTL_MS);
  time.advance(BIND_CODE_TTL_MS);
  assert.equal(codes.take('usr_a', issued.code), null);
  assert.ok(codes.issue(sender('wo-a')), 'a new code after the old one expired');
});

test('an account with too many wrong codes is not checked until the window ends; other accounts are', () => {
  const time = clock();
  const codes = new BindCodes({ now: time.now });
  const issued = codes.issue(sender('wo-a'))!;
  for (let i = 0; i < BIND_CODE_MAX_FAILURES; i += 1) assert.equal(codes.take('usr_a', wrong(issued.code)), null);
  assert.equal(codes.take('usr_a', issued.code), 'limited', 'even the right code is not checked');
  assert.deepEqual(codes.take('usr_b', issued.code), sender('wo-a'), 'another account is not limited');
  time.advance(BIND_CODE_FAILURE_WINDOW_MS);
  const later = codes.issue(sender('wo-c'))!;
  assert.deepEqual(codes.take('usr_a', later.code), sender('wo-c'), 'the limit ends with the window');
});

test('one store per assembly', () => {
  const deps = {};
  assert.equal(bindCodesOf(deps), bindCodesOf(deps));
  assert.notEqual(bindCodesOf(deps), bindCodesOf({}));
});
