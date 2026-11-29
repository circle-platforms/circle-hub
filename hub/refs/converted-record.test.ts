import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { upcastRecordBody } from '../../contracts/src/stored-vocabulary.ts';
import { createTestParserRegistry } from '../testing/parsers.ts';
import { recordDigest, resolveReference, type ReaderIdentity, type RecordRead, type ResolveContext } from './api.ts';

// Decision 206: a reference into a record of the older vocabulary is followed in the body as it is read now. The digest is the
// one of the body as stored; a pointer an older Hub wrote names the places of the stored body, and finds them in the converted one.

const old = (JSON.parse(readFileSync(new URL('../../tests/fixtures/legacy-vocabulary/contract-fixtures.old.json', import.meta.url), 'utf8')) as { values: Record<string, unknown> }).values;
const alice: ReaderIdentity = { user: 'usr_01hzzzzzzzzzzzzzzzzzzzzzza', role: 'user' };
const stored: RecordRead = { kind: 'validation_result', schema: 'validation@1', provenance: 'observed', created_at: '2026-10-21T08:00:00.000Z', body: old.accepted };
const current = upcastRecordBody(stored.kind, stored.schema, stored.body).body;
const digest = recordDigest(stored);
const context = (read: RecordRead): ResolveContext => ({ reader: alice, parsers: createTestParserRegistry(), records: { read: () => read } });
const textOf = async (reference: string, read: RecordRead = { ...stored, current }): Promise<string | null> => {
  const resolved = await resolveReference(reference, context(read));
  return resolved.resolved && resolved.readable ? resolved.text : null;
};

test('a pointer an older Hub wrote finds its place in the converted record, and a pointer in the current words finds the same place', async () => {
  const layer = '#/partitions/%S/0/requirements/1/layers/0/%T';
  assert.equal(await textOf('rec:' + digest + layer.replace('%S', 'delivered').replace('%T', 'terminal')), 'fail');
  assert.equal(await textOf('rec:' + digest + layer.replace('%S', 'accepted').replace('%T', 'verdict')), 'fail');
  const claim = '#/partitions/%S/0/requirements/1/claims/0/qualifier/%T';
  assert.equal(await textOf('rec:' + digest + claim.replace('%S', 'delivered').replace('%T', 'nature')), 'verified');
  assert.equal(await textOf('rec:' + digest + '#/partitions/incomplete/0/reason'), 'declared_skip');
  assert.equal(await textOf('rec:' + digest + '#/partitions/pending/0/reason'), 'declared_skip');
  assert.equal(await textOf('rec:' + digest + '#/partitions/delivered/0/item'), 'doc-1:n7');
});

test('a record read without conversion is followed as it always was', async () => {
  assert.equal(await textOf('rec:' + digest + '#/partitions/delivered/0/requirements/1/layers/0/terminal', stored), 'violation');
  assert.equal(await textOf('rec:' + digest + '#/partitions/accepted/0/item', stored), null, 'the current name is not a place of the stored body');
});

test('the digest is checked against the body as stored, not against the converted one', async () => {
  const tampered = await resolveReference('rec:' + digest, context({ ...stored, body: { ...(old.accepted as object), run: 'run_01jzzzzzzzzzzzzzzzzzzzzzzz' }, current }));
  assert.equal(tampered.resolved, false);
  const converted = await resolveReference('rec:' + digest, context({ ...stored, body: current, current }));
  assert.equal(converted.resolved, false, 'the converted body does not hash to the digest of what was stored');
  assert.equal((await resolveReference('rec:' + digest, context({ ...stored, current }))).resolved, true);
});

test('a place that the conversion merged cannot be named: it is not found, not guessed', async () => {
  const cell = '#/partitions/delivered/0/requirements/0/layers/0/distribution/by_terminal/no_verdict';
  const withRounds = { ...stored, body: { ...(old.accepted as { partitions: { delivered: Array<{ requirements: Array<{ layers: unknown[] }> }> } }), partitions: { ...(old.accepted as { partitions: object }).partitions, delivered: [{ ...(old.accepted as { partitions: { delivered: object[] } }).partitions.delivered[0], requirements: [{ requirement: 'r', status: 'pending', claims: [], layers: [{ layer: 'dynamic', terminal: 'no_verdict', reason: 'integrity_unproven', rounds: [{ round: 1, terminal: 'no_verdict', meets: null }], distribution: { count: 1, by_terminal: { pass: 0, fail: 0, no_verdict: 1, not_run: 0, incomplete: 0 } } }] }] }] } } };
  const converted = upcastRecordBody(stored.kind, stored.schema, withRounds.body).body;
  const read: RecordRead = { ...withRounds, current: converted };
  const reference = 'rec:' + recordDigest(withRounds) + cell;
  assert.equal(await textOf(reference, read), null);
  assert.equal(await textOf('rec:' + recordDigest(withRounds) + '#/partitions/delivered/0/requirements/0/layers/0/distribution/by_terminal/pass', read), '0');
});
