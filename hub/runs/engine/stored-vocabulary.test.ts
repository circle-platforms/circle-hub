// Decision 206 (2026-11-29): what the older Hub stored is read as the current Hub's own. A result and its summary, a run, a stored
// report: the figures a list, a statistic or a page derives from them are the ones a record written now gives, and nothing is written.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { ResultSummaryBody } from '../../../contracts/src/result-summary.ts';
import { RunRecord } from '../../../contracts/src/run.ts';
import { upcastRecordBody } from '../../../contracts/src/stored-vocabulary.ts';
import { StoredValidationResult, deliveryCountsOf } from '../../../contracts/src/validation.ts';
import { canonicalize, newId, recordDigest } from '../../records/api.ts';
import { createPool, Database } from '../../records/db.ts';
import { startPostgres } from '../../testing/postgres.ts';
import { resultStatistics } from '../statistics.ts';
import { openHarness } from './testing/harness.ts';
import { resultSummaryOf, summarize } from './result-summary.ts';
import { INDEX, putRun } from './store.ts';

const fixtures = (name: string) => (JSON.parse(readFileSync(new URL('../../../tests/fixtures/legacy-vocabulary/' + name, import.meta.url), 'utf8')) as { values: Record<string, any> }).values;
const old = fixtures('contract-fixtures.old.json'), current = fixtures('contract-fixtures.current.json');
const plain = (value: unknown): any => JSON.parse(JSON.stringify(value));
const CREATED = '2026-10-23T00:00:00.000Z';
let pg: Awaited<ReturnType<typeof startPostgres>>;
before(async () => { pg = await startPostgres(); });
after(() => pg?.stop());

test('the figures derived from a result of the older Hub are those of a result written now', () => {
  const converted = upcastRecordBody('validation_result', 'validation@1', plain(old.accepted)).body as typeof current.accepted;
  assert.ok(StoredValidationResult.safeParse(converted).success);
  assert.deepEqual(resultStatistics(converted), resultStatistics(current.accepted));
  assert.deepEqual(deliveryCountsOf(converted.partitions), deliveryCountsOf(current.accepted.partitions));
  const refused = upcastRecordBody('validation_result', 'validation@1', plain(old.notAccepted)).body as typeof current.notAccepted;
  assert.deepEqual(resultStatistics(refused), resultStatistics(current.notAccepted));
});

test('a summary the older Hub stored is not read as it is: the summary is worked out again from its result, as for a result that has none', async t => {
  const h = await openHarness(pg);
  t.after(h.close);
  const raw = new Database(createPool(h.kit.database, 1));
  t.after(() => raw.end());
  const insert = async (kind: string, schema: string, body: unknown): Promise<string> => {
    const text = canonicalize(body), digest = recordDigest({ kind, schema, provenance: 'observed', created_at: CREATED, body } as never);
    await raw.query('INSERT INTO records(id,digest,kind,schema,provenance,created_at,body,size) VALUES($1,$2,$3,$4,$5,$6,$7,$8)', [newId('rcd'), digest, kind, schema, 'observed', CREATED, text, Buffer.byteLength(text)]);
    return digest;
  };
  const run = RunRecord.parse({ ...current.runRecord, run: newId('run'), runner: h.alice.id, pack: h.review.pack.id + '@' + h.review.pack.version, pack_digest: h.review.pack.digest, requirements: [], sources: [], items: [], target_basis: [], client_key: 'synthetic-older-result' });
  const stored = await putRun(h.kit.store, run, new Date(run.started_at).toISOString());
  const result = { ...plain(old.accepted), run: run.run, submission: stored.digest };
  const resultDigest = await insert('validation_result', 'validation@1', result);
  const summary = { run: run.run, result: resultDigest, submission: stored.digest, acceptance: 'accepted', system_input: false, statistics: { result: 'delivered_pending', pending: 2, checks: [{ layer: 'static', terminal: 'unchecked', unknown: true, count: 1 }], blockers: [] }, grounds: [], bound: [], unavailable_references: [] };
  const summaryDigest = await insert('result_summary', 'result-summary@1', summary);
  await h.kit.store.addIndex!(summaryDigest, [{ key: INDEX.summaryResult, value: resultDigest }]);
  const before = (await raw.query<{ n: number }>('SELECT count(*)::int AS n FROM records')).rows[0].n;
  const read = await resultSummaryOf(h.kit.store, run.run, resultDigest);
  assert.ok(read, 'the result is read and its summary worked out');
  assert.ok(ResultSummaryBody.safeParse(read).success, 'in the current shape');
  const converted = upcastRecordBody('validation_result', 'validation@1', JSON.parse(canonicalize(result))).body as Parameters<typeof summarize>[0];
  assert.deepEqual(read, summarize(converted, resultDigest));
  assert.deepEqual(read.statistics, resultStatistics({ ...current.accepted, run: run.run }), 'and says what a result written now says');
  assert.notDeepEqual(read.statistics.checks, [{ layer: 'static', verdict: 'inconc', unknown: true, count: 1 }], 'not what the older summary said');
  assert.equal((await raw.query<{ n: number }>('SELECT count(*)::int AS n FROM records')).rows[0].n, before, 'nothing was written');
});

test('a run the older Hub stored is read, listed and started again from as the current Hub reads its own', async t => {
  const h = await openHarness(pg);
  t.after(h.close);
  const raw = new Database(createPool(h.kit.database, 1));
  t.after(() => raw.end());
  const base = RunRecord.parse({ ...current.runRecord, run: newId('run'), runner: h.alice.id, pack: h.review.pack.id + '@' + h.review.pack.version, pack_digest: h.review.pack.digest, requirements: [], sources: [], items: [], target_basis: [], client_key: 'synthetic-older-run' });
  const body = { ...plain(base), target_basis: [{ ...plain(old.claim), qualifier: { ...plain(old.claim).qualifier } }] };
  const text = canonicalize(body), digest = recordDigest({ kind: 'run', schema: 'run@1', provenance: 'observed', created_at: new Date(base.started_at).toISOString(), body } as never);
  await raw.query('INSERT INTO records(id,digest,kind,schema,provenance,created_at,body,size) VALUES($1,$2,$3,$4,$5,$6,$7,$8)', [newId('rcd'), digest, 'run', 'run@1', 'observed', new Date(base.started_at).toISOString(), text, Buffer.byteLength(text)]);
  await h.kit.store.addIndex!(digest, [{ key: INDEX.runId, value: base.run }, { key: INDEX.runUser, value: h.alice.id }, { key: INDEX.runPack, value: base.pack }, { key: INDEX.runStarted, value: new Date(base.started_at).toISOString() + ' ' + base.run }]);
  const detail = await h.service.getRun(h.alice, base.run);
  assert.ok(detail, 'the run is found');
  assert.equal(detail.run.target_basis[0].qualifier.epistemic, 'verified');
  assert.equal((detail.run.target_basis[0].qualifier as unknown as { nature?: string }).nature, undefined);
  assert.equal((await h.kit.store.get(digest))?.body && (plain(base).target_basis ?? []).length, 0, 'the stored body is the one written');
  assert.equal(JSON.parse((await raw.query<{ body: string }>('SELECT body FROM records WHERE digest=$1', [digest])).rows[0].body).target_basis[0].qualifier.nature, 'fact', 'the row still says what the older Hub wrote');
});
