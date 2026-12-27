import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HubReplyError } from './generated/skills/run-tools/hub-client/index.ts';
import { failureOf, failureOfRefusal, ofKind } from './failure.ts';
import { getRetrying, requireBearerToken } from './hub-retry.ts';
import { CallFailure, parseCliOptions } from './text.ts';

const thrown = async (call: () => unknown): Promise<unknown> => { try { await call(); } catch (error) { return error; } throw new Error('nothing was thrown'); };
/** A clock whose pauses take no time. */
const timing = (() => { let at = 0; return { now: () => at, pause: async (ms: number) => { at += ms; } }; })();
const reading = (fetch: () => Promise<Response>) => thrown(() => getRetrying('http://127.0.0.1:9/run-export/x', 'synthetic-token-1234', { timing, fetch }));

test('what kind of failure an error is comes from what it is, whatever it says: the kind it was given, the answer of the Hub, that none came, or the refusal of the command line or the token', async () => {
  const replies: Array<[number, string]> = [[401, 'hub_denied'], [403, 'hub_denied'], [404, 'fault'], [429, 'hub_silent'], [500, 'hub_failed'], [503, 'hub_silent']];
  for (const [status, kind] of replies) assert.equal(failureOf(new HubReplyError(status, 'synthetic')).kind, kind, String(status));
  const refused = Object.assign(new TypeError('synthetic'), { cause: Object.assign(new Error('synthetic'), { code: 'ECONNREFUSED' }) });
  assert.deepEqual([
    await reading(async () => { throw refused; }),
    await reading(async () => { throw new TypeError('synthetic'); }),
    await reading(async () => new Response('synthetic', { status: 503 })),
    await thrown(() => requireBearerToken(async () => '')),
    await thrown(() => parseCliOptions(['--other', 'x'], { state: true }, 'tool --state <file>')),
    ofKind({ kind: 'booking_over' }, new CallFailure('temporarily_unavailable', 'synthetic', 'synthetic')),
    new CallFailure('temporarily_unavailable', 'synthetic', 'synthetic'),
    new CallFailure('invalid_parameters', 'synthetic', 'synthetic'),
    new Error('synthetic'),
  ].map((error) => { const { english, ...failure } = failureOf(error); return [failure, english === undefined]; }), [
    [{ kind: 'hub_silent' }, false], [{ kind: 'hub_silent' }, false], [{ kind: 'hub_silent' }, false], [{ kind: 'key_missing', key: 'HUB_TOKEN' }, false], [{ kind: 'arguments' }, false],
    [{ kind: 'booking_over' }, true], [{ kind: 'hub_failed' }, true], [{ kind: 'fault' }, true], [{ kind: 'fault' }, true]], 'and what it says to a model goes along where it says that');
});

test('what a refusal of the Hub comes to is read from the registered codes of its errors and the places that they name', () => {
  for (const [code, path, failure] of [
    ['LEASE_EXPIRED', undefined, { kind: 'booking_over' }], ['SOURCE_ABSENT', '/booking/run', { kind: 'booking_over' }],
    ['SOURCE_ABSENT', '/inputs/subject', { kind: 'mind_map_unreadable' }], ['SOURCE_NOT_PERMITTED', '/inputs/subject', { kind: 'mind_map_unreadable' }], ['SOURCE_NOT_PERMITTED', '/product', { kind: 'hub_denied' }],
    ['SOURCE_RETRYABLE', '/build', { kind: 'source_unread', what: 'knowledge' }], ['SOURCE_READ_FAILED', '/inputs/evidence', { kind: 'source_unread', what: 'evidence' }],
    ['SOURCE_ABSENT', '/inputs/evidence/0', { kind: 'specification_unreadable' }], ['SOURCE_NOT_PERMITTED', '/inputs/evidence/1', { kind: 'specification_unreadable' }], ['SOURCE_UNPARSEABLE', '/inputs/evidence/0', { kind: 'specification_unreadable' }],
    // Matrix row 602: a booking whose device list was registered anew was told as manuals that the Hub had not read.
    ['SOURCE_READ_FAILED', '/booking/run', { kind: 'source_unread', what: 'documents' }], ['SOURCE_RETRYABLE', '/version', { kind: 'source_unread', what: 'knowledge' }], ['SOURCE_UNAVAILABLE', undefined, { kind: 'source_unread', what: 'documents' }],
    ['recompose.autoid_ambiguous', '/inputs/subject', { kind: 'mind_map_refused', what: 'repeated' }], ['case-compile.profile_invalid', '/inputs/profile', { kind: 'hub_refused' }],
  ] as const) assert.deepEqual(failureOfRefusal([{ code, message: 'synthetic', ...(path === undefined ? {} : { path }) }]), failure, code + ' ' + String(path));
  assert.deepEqual([failureOfRefusal(undefined), failureOfRefusal([])], [{ kind: 'hub_refused' }, { kind: 'hub_refused' }]);
});
