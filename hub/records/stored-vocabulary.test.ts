import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { upcastRecordBody } from '../../contracts/src/stored-vocabulary.ts';
import { startPostgres } from '../testing/postgres.ts';
import { openTestRecords } from '../testing/records.ts';
import { canonicalize } from './canonical.ts';
import { createPool, Database } from './db.ts';
import { IntegrityError } from './errors.ts';
import { digestOf, recordDigest } from './digest.ts';
import { newId } from './ids.ts';

// Decision 206 (2026-11-29): a record the older Hub wrote is read in the current vocabulary, and nothing about it is written.

const old = (JSON.parse(readFileSync(new URL('../../tests/fixtures/legacy-vocabulary/contract-fixtures.old.json', import.meta.url), 'utf8')) as { values: Record<string, unknown> }).values;
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
const CREATED = '2026-10-23T00:00:00.000Z';
const SENTINEL = 'SYNTHETIC_PRIVATE_BODY_TEXT';

async function kitWithRaw() {
  const postgres = await startPostgres();
  const kit = await openTestRecords({ postgres });
  const raw = new Database(createPool(kit.database, 1));
  const insert = async (kind: string, schema: string, body: unknown): Promise<{ digest: string; text: string }> => {
    const text = canonicalize(body);
    const digest = recordDigest({ kind, schema, provenance: 'observed', created_at: CREATED, body });
    await raw.query('INSERT INTO records(id,digest,kind,schema,provenance,created_at,body,size) VALUES($1,$2,$3,$4,$5,$6,$7,$8)', [newId('rcd'), digest, kind, schema, 'observed', CREATED, text, Buffer.byteLength(text)]);
    return { digest, text };
  };
  const rows = async (): Promise<Array<{ digest: string; body: string }>> => (await raw.query<{ digest: string; body: string }>('SELECT digest, body FROM records ORDER BY seq')).rows;
  return { kit, insert, rows, close: async () => { await raw.end(); await kit.close(); await postgres.stop(); } };
}

const oldClaim = (extra: Record<string, unknown> = {}) => ({
  statement: { text: SENTINEL, verdict: 'support' },
  qualifier: { nature: 'fact', provenance: 'projected', marks: [] },
  grounds: [], warrant: { producer: 'function', id: 'rule@1' }, validity: { status: 'valid', bound: [], premises: [] }, ...extra,
});

test('records of the older vocabulary are read in the current one by every read of the store, and are left as they were written', async t => {
  const h = await kitWithRaw();
  t.after(() => h.close());
  const written = {
    claim: await h.insert('claim', 'claim@1', oldClaim()),
    result: await h.insert('validation_result', 'validation@1', old.accepted),
    run: await h.insert('run', 'run@1', old.hubRun),
    submission: await h.insert('submission', 'submission@1', old.submission),
    round: await h.insert('action', 'action@1', { action: 'validate', run: null, item: null, inputs: [], component: 'dispatch@1', lease: null, started_at: CREATED, ended_at: CREATED, result: 'completed', error_code: null, acceptance: null, codes: [], detail: { job: 'a'.repeat(64), phase: 'round', round: 1, terminal: 'no_verdict', meets: null } }),
  };
  const before = await h.rows();
  const expected = (kind: string, schema: string, body: unknown) => upcastRecordBody(kind, schema, body).body;
  const bodies = { claim: ['claim', 'claim@1', oldClaim()], result: ['validation_result', 'validation@1', old.accepted], run: ['run', 'run@1', old.hubRun], submission: ['submission', 'submission@1', old.submission], round: ['action', 'action@1', JSON.parse(before.find(row => row.digest === written.round.digest)!.body)] } as const;
  for (const [name, [kind, schema, body]] of Object.entries(bodies)) {
    const record = await h.kit.store.get(written[name as keyof typeof written].digest);
    assert.ok(record, name);
    assert.deepEqual(plain(record.body), plain(expected(kind, schema, body)), name + ' is read in the current vocabulary');
    assert.deepEqual(plain(record.stored_body), plain(body), name + ' keeps the body as written');
    assert.equal(record.digest, written[name as keyof typeof written].digest);
  }
  const many = await h.kit.store.getMany(Object.values(written).map(row => row.digest));
  assert.equal(many.size, 5);
  for (const record of many.values()) assert.notEqual(record.stored_body, undefined, record.kind + ' read in a batch is converted too');
  const listed = await h.kit.store.list({ kind: 'validation_result', limit: 10 });
  assert.deepEqual(plain(listed.items[0].body), plain(expected('validation_result', 'validation@1', old.accepted)), 'a page of records is converted');
  const byId = await h.kit.store.getById((await h.kit.store.get(written.claim.digest))!.id);
  assert.ok(byId?.stored_body, 'and the read by id');
  const query = { key: 'synthetic.round', values: ['one'], kind: 'action' as const };
  await h.kit.store.addIndex!(written.round.digest, [{ key: query.key, value: 'one' }]);
  const project = (r: { body: unknown; stored_body?: unknown }) => digestOf([r.body, r.stored_body]);
  const projected = (await h.kit.store.findMany(query)).map(project);
  assert.deepEqual(await h.kit.store.findManyProjected!(query, project), projected);
  assert.deepEqual(await h.kit.store.findManyProjected!(query, project), projected);
  assert.deepEqual(await h.rows(), before, 'the rows are the same, byte for byte: reading wrote nothing and rewrote nothing');
});

test('a record already in the current vocabulary, a summary of the older shape and a kind the model left alone come back as stored', async t => {
  const h = await kitWithRaw();
  t.after(() => h.close());
  const current = upcastRecordBody('claim', 'claim@1', oldClaim()).body;
  const currentRow = await h.insert('claim', 'claim@1', current);
  const summary = { run: 'run_01jacd5z8q3w7v9h2k4m6n8p0r', result: 'a'.repeat(64), submission: 'b'.repeat(64), acceptance: 'accepted', system_input: false, statistics: { result: 'passed', pending: 0, checks: [], blockers: [] }, grounds: [], bound: [], unavailable_references: [] };
  const summaryRow = await h.insert('result_summary', 'result-summary@1', summary);
  const entry = await h.insert('tree_node', 'tree_node@1', { terminal: 'pass', nature: 'fact', partitions: { delivered: [] } });
  const record = await h.kit.store.get(currentRow.digest);
  assert.equal(record?.stored_body, undefined);
  assert.deepEqual(plain(record?.body), plain(current));
  const old = await h.kit.store.get(summaryRow.digest);
  assert.deepEqual(plain(old?.body), plain(summary), 'a summary is a projection of its result: the reader that does not find the current shape reads the result');
  assert.equal(old?.stored_body, undefined);
  assert.deepEqual(plain((await h.kit.store.get(entry.digest))?.body), { terminal: 'pass', nature: 'fact', partitions: { delivered: [] } });
});

test('a record that holds both vocabularies, and one whose old word needs a fact it does not hold, are refused with the registered code and a fix; the message names the record, not its content', async t => {
  const h = await kitWithRaw();
  t.after(() => h.close());
  const both = oldClaim();
  (both.qualifier as Record<string, unknown>).epistemic = 'verified';
  const mixed = await h.insert('claim', 'claim@1', both);
  const result = JSON.parse(JSON.stringify(old.accepted));
  delete result.partitions.delivered[0].requirements[1].layers[0].code;
  const layer = result.partitions.delivered[1].requirements[1].layers[0];
  delete layer.reason;
  const undecided = await h.insert('validation_result', 'validation@1', result);
  for (const [name, row, problem] of [['mixed', mixed, 'mixed'], ['undecided', undecided, 'undecidable']] as const) {
    await assert.rejects(() => h.kit.store.get(row.digest), (error: unknown) => {
      assert.ok(error instanceof IntegrityError, name);
      assert.equal(error.code, 'RECORD_VOCABULARY_UNREADABLE', 'the code registered for this refusal, not the nearest one of model 97');
      assert.equal(error.detail.problem, problem);
      assert.equal(error.detail.digest, row.digest);
      assert.match(String(error.detail.record), /^rcd_/);
      assert.ok(error.fix && /records verify --shape/.test(error.fix));
      assert.ok(!error.message.includes(SENTINEL), 'no content in the message');
      return true;
    });
  }
  await assert.rejects(() => h.kit.store.list({ kind: 'claim', limit: 10 }), IntegrityError, 'a page that holds one of them is refused as a whole, as a record whose digest does not match is');
});
