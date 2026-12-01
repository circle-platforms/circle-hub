import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chmod, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import pg from 'pg';
import { PROTOCOL_CODES } from '../../contracts/generated/protocol.ts';
import { labelOf } from '../../contracts/generated/vocabulary.ts';
import { startPostgres } from '../testing/postgres.ts';
import type { TemporaryPostgres } from '../testing/postgres.ts';
import { openTestRecords, storeLegacyAcceptance, storeLegacyHeld } from '../testing/records.ts';
import type { TestRecordsKit } from '../testing/records.ts';
import { CONTENT_SCANNER,CREDENTIAL_SCANNER,scanForCredentials, type ActionBody, type IngestInput, type Principal, type SourceArtifactBody, type Visibility } from './api.ts';
import { artifactShareKey, RECORD_SCHEMAS } from './constants.ts';
import { digestOf, sha256Hex } from './digest.ts';
import { runRecord } from '../../contracts/src/fixtures.ts';
import { IntegrityError, LimitError, RecordsError } from './errors.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

async function dump(kit: TestRecordsKit): Promise<string> {
  const client = new pg.Client({ ...kit.database, ssl: false });
  await client.connect();
  try {
    const tables = ['records', 'record_index', 'objects', 'call_logs'];
    const parts: string[] = [];
    for (const table of tables) parts.push(JSON.stringify((await client.query(`SELECT * FROM ${table}`)).rows));
    return parts.join('\n');
  } finally {
    await client.end();
  }
}

async function people(kit: TestRecordsKit) {
  const { user: admin } = await kit.principals.bootstrapAdmin('管理员');
  const uploader = await kit.principals.createUser(admin, '上传者');
  const other = await kit.principals.createUser(admin, '旁人');
  const packUser = await kit.principals.createUser(admin, '包用户');
  const shared = await kit.principals.createUser(admin, '受众');
  const p = (user: { id: string; name: string; role: 'user' | 'admin' }): Principal => ({ id: user.id, name: user.name, role: user.role });
  return { admin: p(admin), uploader: p(uploader), other: p(other), packUser: p(packUser), shared: p(shared) };
}

function upload(by: Principal, bytes: Uint8Array, visibility?: Partial<Visibility>): IngestInput {
  return {
    bytes,
    mediaType: 'text/markdown',
    origin: { upload: { session: 'sess-synthetic-1', message: 'msg-7' } },
    author: { user: by.id, declared: '合成作者' },
    provenanceType: 'declared',
    visibility: { readers: [by.id], admins: true, packs: [], shareable: true, ...visibility },
    name: '用例说明.md',
  };
}

async function openArtifacts(t: import('node:test').TestContext, limits?: NonNullable<Parameters<typeof openTestRecords>[0]>['limits']) {
  const kit = await openTestRecords({ postgres, ...(limits ? { limits } : {}) });
  t.after(() => kit.close());
  return { kit, ...(await people(kit)) };
}

test('a clean upload stores the bytes and a source_artifact record; repeating it returns the same record', async (t) => {
  const { kit, uploader, admin } = await openArtifacts(t);
  const bytes = Buffer.from('# 用例\n\n预期：返回成功。\n');
  const artifact = await kit.artifacts.ingest(upload(uploader, bytes));
  assert.equal(artifact.kind, 'source_artifact');
  assert.equal(artifact.schema, 'source_artifact@1');
  assert.equal(artifact.provenance, 'declared');
  const body = artifact.body;
  assert.equal(body.sha256, sha256Hex(bytes));
  assert.equal(body.size, bytes.byteLength);
  assert.equal(body.media_type, 'text/markdown');
  assert.equal(body.read_tier, 'model_readable');
  assert.equal(body.provenance_type, 'declared');
  assert.deepEqual(body.origin, { upload: { session: 'sess-synthetic-1', message: 'msg-7' } });
  assert.deepEqual(body.author, { user: uploader.id, declared: '合成作者' });
  assert.deepEqual(body.scan, { scanner: CONTENT_SCANNER, inspected: true, clean: true, findings: [], truncated: false });
  assert.deepEqual(Buffer.from((await kit.artifacts.source(uploader, body.sha256))?.bytes ?? []), bytes);
  assert.deepEqual(Buffer.from((await kit.artifacts.trustedBytes(body.sha256)) ?? []), bytes);
  const again = await kit.artifacts.ingest(upload(uploader, bytes));
  assert.equal(again.digest, artifact.digest);
  // The same bytes uploaded by an admin are another record of the same object.
  const second = await kit.artifacts.ingest(upload(admin, bytes));
  assert.notEqual(second.digest, artifact.digest);
  assert.equal((await kit.artifacts.records(body.sha256)).length, 2);
  assert.deepEqual(await readdir(join(kit.dataDir, 'objects', body.sha256.slice(0, 2))), [body.sha256]);
});

test('explicit capture times distinguish equal bytes and the same capture replays idempotently', async (t) => {
  const { kit, uploader } = await openArtifacts(t);
  const input = { ...upload(uploader, Buffer.from('synthetic repeated capture')), provenanceType: 'client_captured' as const };
  const first = await kit.artifacts.ingest({ ...input, capturedAt: '2026-10-27T08:00:00.000Z' });
  const second = await kit.artifacts.ingest({ ...input, capturedAt: '2026-10-27T08:00:01.000Z' });
  const replay = await kit.artifacts.ingest({ ...input, capturedAt: '2026-10-27T08:00:00.000Z' });
  assert.notEqual(first.digest, second.digest);
  assert.equal(replay.digest, first.digest);
  assert.notEqual(first.created_at, second.created_at);
  assert.equal((await kit.artifacts.records(first.body.sha256)).length, 2);
});

test('a fresh capture creates a new identity when an old record has no time-source marker', async (t) => {
  const { kit, uploader } = await openArtifacts(t);
  const bytes = Buffer.from('synthetic legacy capture');
  const capturedAt = '2026-10-27T08:00:00.000Z';
  // The record main wrote: its uploads named no capture time, and their dedupe key had none.
  const input = { ...upload(uploader, bytes), provenanceType: 'client_captured' as const };
  const body: SourceArtifactBody = {
    sha256: sha256Hex(bytes), size: bytes.byteLength, media_type: 'text/markdown', name: '用例说明.md',
    origin: { upload: { session: 'sess-synthetic-1', message: 'msg-7' } }, author: { user: uploader.id, declared: '合成作者' },
    captured_at: capturedAt, provenance_type: 'client_captured', read_tier: 'model_readable', requested_read_tier: 'model_readable',
    visibility: { readers: [uploader.id], admins: true, packs: [], shareable: true }, scan: scanForCredentials(bytes),
  };
  const dedupe = digestOf({
    sha256: body.sha256, media_type: body.media_type, name: body.name, origin: body.origin,
    author: body.author, provenance_type: body.provenance_type, read_tier: body.read_tier, visibility: body.visibility,
    requested_read_tier: undefined, accepted: undefined, derived: undefined,
  });
  await kit.objects.put(bytes, body.media_type);
  const legacy = await kit.store.put({
    kind: 'source_artifact', schema: RECORD_SCHEMAS.source_artifact, provenance: 'client_captured', created_at: '2026-10-27T08:00:02.000Z', body,
    index: [{ key: 'artifact.sha256', value: body.sha256 }, { key: 'artifact.dedupe', value: dedupe }, { key: 'artifact.reader', value: uploader.id }, { key: 'artifact.author', value: uploader.id }],
  });
  const replay = await kit.artifacts.ingest(input);
  assert.equal(replay.digest, legacy.digest);
  assert.equal(replay.body.captured_at_declared, undefined);
  const fresh = await kit.artifacts.ingest({ ...input, capturedAt: '2026-10-27T08:00:01.000Z' });
  assert.notEqual(fresh.digest, legacy.digest);
  assert.equal(fresh.body.captured_at_declared, true);
  assert.equal((await kit.store.get<SourceArtifactBody>(legacy.digest))?.body.captured_at_declared, undefined);
});

test('a connector answer read again at another time reuses its record, as before capture times existed', async (t) => {
  const { kit, uploader } = await openArtifacts(t);
  const read = {
    bytes: Buffer.from('synthetic connector answer'), mediaType: 'application/json',
    origin: { read: { object: 'synthetic:item:obj-1', resource: 'res-synthetic', action: null } }, author: { user: null },
    provenanceType: 'observed' as const, visibility: { readers: [uploader.id], admins: true, packs: [], shareable: false },
    name: 'synthetic-read/answer',
  };
  const first = await kit.artifacts.ingest({ ...read, capturedAt: '2026-10-27T08:00:00.000Z' });
  const again = await kit.artifacts.ingest({ ...read, capturedAt: '2026-10-27T09:30:00.000Z' });
  assert.equal(again.digest, first.digest, 'the same answer read later is the same record');
  assert.equal(Object.hasOwn(first.body, 'captured_at_declared'), false, 'not an upload: no capture declaration either way');
  assert.equal((await kit.artifacts.records(first.body.sha256)).length, 1);
});

// Issue 194 (owner, 2026-11-11): content is material for its readers. Nothing in it is refused, withheld or sent for review
// because it looks like a credential; the tests after this one open their records with the detectors that used to decide,
// which still govern the records stored under them.
test('content that looks like it carries a credential is stored and read like any other: an upload, a connector answer, bytes that are not text', async (t) => {
  const { kit, uploader, other, admin } = await openArtifacts(t);
  const bytes = Buffer.from('登录步骤\npassword=Synth3tic9x\nAuthorization: Bearer synthetic-token-0123456789abcdef\n');
  const uploaded = await kit.artifacts.ingest(upload(uploader, bytes));
  assert.equal(uploaded.body.read_tier, 'model_readable');
  assert.deepEqual(uploaded.body.scan, { scanner: CONTENT_SCANNER, inspected: true, clean: true, findings: [], truncated: false });
  assert.deepEqual(Buffer.from((await kit.artifacts.source(uploader, uploaded.body.sha256))?.bytes ?? []), bytes, 'the uploader reads the bytes as they are');
  assert.equal(await kit.artifacts.source(other, uploaded.body.sha256), null, 'who may read it is decided as before');
  const read = await kit.artifacts.ingest({
    bytes, mediaType: 'text/plain', origin: { read: { object: 'synthetic:document:login-steps' } }, author: { user: null },
    provenanceType: 'observed', visibility: { readers: [], admins: true, packs: [], shareable: false },
  });
  assert.equal(read.body.read_tier, 'model_readable');
  assert.deepEqual(Buffer.from((await kit.artifacts.source(admin, read.body.sha256, { record: read.digest }))?.bytes ?? []), bytes);
  const archive = gzipSync(bytes);
  const binary = await kit.artifacts.ingest({ ...upload(uploader, archive), mediaType: 'application/gzip' });
  assert.equal(binary.body.read_tier, 'model_readable');
  assert.deepEqual(binary.body.scan, { scanner: CONTENT_SCANNER, inspected: true, clean: true, findings: [], truncated: false });
  // A tier asked for explicitly is still kept: only the scan no longer decides one.
  const kept = await kit.artifacts.ingest({ ...upload(uploader, Buffer.from('合成：明确要求仅保留的内容')), readTier: 'retain_only' });
  assert.equal(kept.body.read_tier, 'retain_only');
  assert.equal((await kit.artifacts.source(uploader, kept.body.sha256))?.bytes ?? null, null);
});

test('a connector read an older Hub held for a credential stays retain_only and its text is not returned', async (t) => {
  const { kit, admin } = await openArtifacts(t);
  const bytes = Buffer.from(["config",":\n  ap","i_key ","= 'abc","123def","456ghi","'\n"].join(''));
  // Held when it was read, under the detectors of credential-scan@3 (issue 194); no running Hub holds a read any more.
  const artifact = await storeLegacyHeld(kit, { bytes, mediaType: 'text/plain', object: 'manuals:file:spec/config.md@3', visibility: { readers: [], admins: true, packs: [], shareable: false } });
  assert.equal(artifact.body.read_tier, 'retain_only');
  assert.equal(artifact.body.scan.clean, false);
  assert.equal(artifact.provenance, 'observed');
  const view = await kit.artifacts.text(admin, artifact.body.sha256);
  assert.deepEqual({ readable: view?.readable, text: view?.text, note: view?.note }, { readable: false, text: undefined, note: labelOf('validity_status', 'credential_unreadable') });
  // A read by reference never returns the original of a credential hit (B02 R[4]), to models and functions alike.
  for (const consumer of ['model', 'function', 'human'] as const) {
    const source = await kit.artifacts.source(admin, artifact.body.sha256, { consumer });
    assert.deepEqual(
      { bytes: source?.bytes, readTier: source?.readTier, note: source?.note, size: source?.size },
      { bytes: null, readTier: 'retain_only', note: labelOf('validity_status', 'credential_unreadable'), size: bytes.byteLength },
      consumer,
    );
  }
  // The bytes are still kept, for trusted maintenance only (backup verification, re-scanning).
  assert.deepEqual(Buffer.from((await kit.artifacts.trustedBytes(artifact.body.sha256)) ?? []), bytes);
  const restrictedBytes = Buffer.from('函数才能读的字节');
  const restricted = await kit.artifacts.ingest({ ...upload(admin, restrictedBytes), readTier: 'function_bytes_only' });
  assert.equal((await kit.artifacts.text(admin, restricted.body.sha256))?.note, labelOf('read_tier', 'function_bytes_only'));
  // function_bytes_only: bytes for functions only (B02 F[5]).
  assert.equal((await kit.artifacts.source(admin, restricted.body.sha256))?.bytes, null);
  assert.deepEqual(Buffer.from((await kit.artifacts.source(admin, restricted.body.sha256, { consumer: 'function' }))?.bytes ?? []), restrictedBytes);
  await assert.rejects(kit.artifacts.source(admin, restricted.body.sha256, { consumer: 'pack' as never }), TypeError);
  // The same bytes in a later record a model may read: that record decides every view, the same one for all of them.
  const later = await kit.artifacts.ingest({ ...upload(admin, restrictedBytes), name: '另一份.md' });
  const view2 = await kit.artifacts.text(admin, restricted.body.sha256);
  assert.equal(view2?.readable, true);
  assert.equal(view2?.text, '函数才能读的字节');
  assert.equal(view2?.artifact.digest, later.digest);
  assert.equal((await kit.artifacts.readable(admin, restricted.body.sha256))?.digest, later.digest);
  assert.equal((await kit.artifacts.source(admin, restricted.body.sha256))?.artifact.digest, later.digest);
});

test('a read an older Hub held stays held for every reader, reaches an administrator\'s export only, and a new read of the object makes a readable record (decision 161)', async (t) => {
  const { kit, admin } = await openArtifacts(t);
  const bytes = Buffer.from('settings\nDB_PASS=Synth3tic9x\n');
  const sha = sha256Hex(bytes);
  const visibility = { readers: [], admins: true, packs: [], shareable: false };
  const held = await storeLegacyHeld(kit, { bytes, mediaType: 'text/plain', object: 'manuals:file:settings@1', visibility });
  assert.equal(held.body.scan.scanner, CREDENTIAL_SCANNER);
  for (const consumer of ['model', 'function', 'human'] as const) {
    const source = await kit.artifacts.source(admin, sha, { consumer });
    assert.deepEqual({ bytes: source?.bytes, readTier: source?.readTier }, { bytes: null, readTier: 'retain_only' }, consumer);
  }
  assert.equal((await kit.artifacts.text(admin, sha))?.readable, false);
  // What `circle-hub original export` hands an administrator, and no one else.
  assert.deepEqual(Buffer.from((await kit.artifacts.trustedBytes(sha)) ?? []), bytes);
  // Reading the same object again stores a new record under the content scan; reads of the bytes take that record.
  const read = await kit.artifacts.ingest({ bytes, mediaType: 'text/plain', origin: { read: { object: 'manuals:file:settings@1' } }, author: { user: null }, provenanceType: 'observed', visibility });
  assert.notEqual(read.digest, held.digest);
  assert.equal(read.body.scan.scanner, CONTENT_SCANNER);
  assert.equal(read.body.read_tier, 'model_readable');
  assert.deepEqual({ readable: (await kit.artifacts.text(admin, sha))?.readable, tier: (await kit.artifacts.source(admin, sha))?.readTier }, { readable: true, tier: 'model_readable' });
  // The new record does not release the held one: a read that names it still gets retain_only, and nothing is rewritten.
  assert.deepEqual({ tier: (await kit.artifacts.source(admin, sha, { record: held.digest }))?.readTier, stored: (await kit.store.get<SourceArtifactBody>(held.digest))?.body.read_tier }, { tier: 'retain_only', stored: 'retain_only' });
  assert.deepEqual(Buffer.from((await kit.artifacts.source(admin, sha, { record: read.digest }))?.bytes ?? []), bytes);
});

test('an acceptance an older Hub recorded keeps a held read readable, also after a new read of the object (decision 161)', async (t) => {
  const { kit, admin } = await openArtifacts(t);
  const bytes = Buffer.from('copy ftp://user:Ftp4e5f6a7b9@192.0.2.10/images/system.bin flash:\n');
  const sha = sha256Hex(bytes);
  const visibility = { readers: [], admins: true, packs: [], shareable: false };
  const held = await storeLegacyHeld(kit, { bytes, mediaType: 'text/plain', object: 'manuals:file:cli/copy.md@1', visibility });
  assert.equal((await kit.artifacts.source(admin, sha))?.readTier, 'retain_only');
  const accepted = await storeLegacyAcceptance(kit, admin, held);
  const before = await kit.artifacts.source(admin, sha);
  assert.deepEqual({ tier: before?.readTier, kind: before?.acceptance?.kind, bytes: Buffer.from(before?.bytes ?? []) }, { tier: 'model_readable', kind: 'direct', bytes });
  assert.equal(before?.acceptance?.kind === 'direct' ? before.acceptance.acceptance.authorization : null, accepted.digest);
  const read = await kit.artifacts.ingest({ bytes, mediaType: 'text/plain', origin: { read: { object: 'manuals:file:cli/copy.md@1' } }, author: { user: null }, provenanceType: 'observed', visibility });
  assert.equal(read.body.read_tier, 'model_readable');
  // The newer record answers reads of the bytes; one that names the accepted record still reads it, as before.
  assert.equal((await kit.artifacts.source(admin, sha))?.artifact.digest, read.digest);
  const named = await kit.artifacts.source(admin, sha, { record: held.digest });
  assert.deepEqual({ tier: named?.readTier, bytes: Buffer.from(named?.bytes ?? []) }, { tier: 'model_readable', bytes });
});

const adminVis: { readers: string[]; admins: boolean; packs: string[]; shareable: boolean } = { readers: [], admins: true, packs: [], shareable: false };
const legacyCleanBody = (sha256: string, size: number) => ({
  sha256, size, media_type: 'text/plain', name: null, author: { user: null, declared: null },
  origin: { generated: { generator: 'synthetic-exporter@1', inputs: [], read_back: null } },
  captured_at: '2026-10-01T00:00:00.000Z', provenance_type: 'observed', read_tier: 'model_readable',
  visibility: adminVis, scan: { scanner: 'credential-scan@1', inspected: true, clean: true, findings: [], truncated: false },
});

test('a credential hit by the newest scanner makes the bytes retain_only for every record of them', async (t) => {
  const { kit, admin } = await openArtifacts(t);
  const bytes = Buffer.from('settings\nDB_PASS=Synth3tic9x\n');
  const sha = sha256Hex(bytes);
  // A record written by an older scanner that missed the credential (simulated directly in the store).
  await kit.objects.put(bytes, 'text/plain');
  await kit.store.put({ kind: 'source_artifact', schema: 'source_artifact@1', provenance: 'observed', body: legacyCleanBody(sha, bytes.byteLength), index: [{ key: 'artifact.sha256', value: sha }] });
  assert.equal((await kit.artifacts.text(admin, sha))?.readable, true);
  // A newer scanner found it (credential-scan@3, in a record an older Hub stored): every view turns to retain_only.
  const rescanned = await storeLegacyHeld(kit, { bytes, mediaType: 'text/plain', object: 'manuals:file:settings@2', visibility: adminVis });
  assert.equal(rescanned.body.scan.findings.length, 1);
  assert.deepEqual({ readable: (await kit.artifacts.text(admin, sha))?.readable, tier: (await kit.artifacts.source(admin, sha))?.readTier }, { readable: false, tier: 'retain_only' });
  assert.equal((await kit.artifacts.source(admin, sha, { consumer: 'function' }))?.bytes, null);
  // A read under the content scan makes a readable record of its own, and releases neither of the older ones (decision 161).
  const read = await kit.artifacts.ingest({ bytes, mediaType: 'text/plain', origin: { read: { object: 'manuals:file:settings@3' } }, author: { user: null }, provenanceType: 'observed', visibility: adminVis });
  assert.equal((await kit.artifacts.source(admin, sha))?.artifact.digest, read.digest);
  assert.equal((await kit.artifacts.source(admin, sha))?.readTier, 'model_readable');
  for (const record of [rescanned.digest, (await kit.artifacts.records(sha))[0].digest]) assert.equal((await kit.artifacts.source(admin, sha, { record }))?.readTier, 'retain_only', record);
});

test('a run reading its bound generated record on its own authority takes the newest scan of the bytes into account (B02 R[4])', async (t) => {
  const { kit, uploader } = await openArtifacts(t);
  const bytes = Buffer.from('exported\nDB_PASS=Synth3tic9y\n');
  const sha = sha256Hex(bytes);
  // A private generated record an older scanner wrote without the hit, bound to a run of the uploader's.
  await kit.objects.put(bytes, 'text/plain');
  const old = await kit.store.put({ kind: 'source_artifact', schema: 'source_artifact@1', provenance: 'observed', index: [{ key: 'artifact.sha256', value: sha }], body: legacyCleanBody(sha, bytes.byteLength) });
  const run = 'run_01arz3ndektsv4rrffq69g5faw';
  await kit.store.put({ kind: 'run', schema: 'run@1', provenance: 'observed', index: [{ key: 'runs.id', value: run }], body: {
    ...runRecord, run, runner: uploader.id, sources: [{ reference: `src:${sha}`, role: 'subject', artifact: old.digest }],
    items: [{ id: 'synthetic', label: '合成', location: `src:${sha}`, fields: {} }],
  } });
  assert.equal((await kit.artifacts.sourceForRun(uploader, sha, run, { consumer: 'function' }))?.readTier, 'model_readable');
  // A newer scanner found the credential in a newer record of the same bytes (credential-scan@3, stored by an older Hub):
  // the run's read is held back too.
  const rescanned = await storeLegacyHeld(kit, { bytes, mediaType: 'text/plain', object: 'exports:file:settings@2', visibility: adminVis });
  assert.equal(rescanned.body.scan.findings.length, 1);
  const held = await kit.artifacts.sourceForRun(uploader, sha, run, { consumer: 'function' });
  assert.equal(held?.artifact.digest, old.digest);
  assert.deepEqual({ tier: held?.readTier, bytes: held?.bytes }, { tier: 'retain_only', bytes: null });
});

test('an ordinary upload is its uploader\'s own: an administrator reads it only when a run he may see binds it, or when it is shared or held by the team (B02 R[3], R[7]; decision 206, ruling of 2026-11-30)', async (t) => {
  const { kit, admin, uploader, other } = await openArtifacts(t);
  const second = await kit.principals.createUser(admin, '二号管理员', 'admin');
  const secondAdmin: Principal = { id: second.id, name: second.name, role: 'admin' };
  const loose = await kit.artifacts.ingest(upload(uploader, Buffer.from('synthetic loose upload')));
  const sha = loose.body.sha256;
  // Loose: uploaded, in no knowledge base, bound by no run. Only the uploader reads it, and no door says it exists to the others.
  const readers: Array<[string, Principal, boolean]> = [['uploader', uploader, true], ['administrator', admin, false], ['another administrator', secondAdmin, false], ['another member', other, false]];
  for (const [name, who, allowed] of readers) {
    assert.equal(await kit.artifacts.canRead(who, loose), allowed, `${name} reading`);
    assert.equal((await kit.artifacts.readable(who, sha))?.digest ?? null, allowed ? loose.digest : null, `${name} readable`);
    assert.equal((await kit.artifacts.text(who, sha))?.artifact.digest ?? null, allowed ? loose.digest : null, `${name} text`);
    assert.equal((await kit.artifacts.source(who, sha))?.artifact.digest ?? null, allowed ? loose.digest : null, `${name} source`);
  }
  // An administrator's own upload is his own in the same way; an operation capture feeds the team's knowledge and keeps its audience.
  const adminsOwn = await kit.artifacts.ingest(upload(admin, Buffer.from('synthetic loose upload of an administrator')));
  assert.equal(await kit.artifacts.canRead(admin, adminsOwn), true);
  assert.equal(await kit.artifacts.canRead(secondAdmin, adminsOwn), false);
  const capture = await kit.artifacts.ingest({ ...upload(uploader, Buffer.from('synthetic operation capture')), provenanceType: 'client_captured' });
  assert.equal(await kit.artifacts.canRead(admin, capture), true);
  // A private member run that binds it lends it to nobody but its runner, whatever his role.
  const binding = { role: 'subject' as const, slot: 'map', reference: `src:${sha}`, artifact: loose.digest, upload_declaration: { by: uploader.id } };
  const privateRun = { ...runRecord, run: 'run_01arzte2b0dy6pj8cd4avj118v', runner: uploader.id, private_member_run: true, sources: [binding] };
  await kit.store.put({ kind: 'run', schema: 'run@1', provenance: 'declared', body: privateRun, index: [{ key: 'runs.id', value: privateRun.run }] });
  assert.equal(await kit.artifacts.sourceForRun(admin, sha, privateRun.run), null, 'a private member run is its runner\'s alone');
  assert.ok(await kit.artifacts.sourceForRun(uploader, sha, privateRun.run));
  assert.equal(await kit.artifacts.canRead(admin, loose), false, 'bound by a run he may not see, it is still its uploader\'s alone');
  // A run of the team that binds it: the run's visibility applies. The administrator reads it, in the run and outside it; a member
  // the run is not shared with does not, and one it is shared with reads it in the run only (R[7]).
  const bound = { ...runRecord, run: 'run_01arzte2b0dy6pj8cd4avj118t', runner: uploader.id, sources: [binding] };
  await kit.store.put({ kind: 'run', schema: 'run@1', provenance: 'declared', body: bound, index: [{ key: 'runs.id', value: bound.run }] });
  assert.ok(await kit.artifacts.sourceForRun(admin, sha, bound.run), 'the administrator reads it in the run that bound it');
  assert.ok(await kit.artifacts.sourceForRun(uploader, sha, bound.run));
  assert.equal(await kit.artifacts.sourceForRun(other, sha, bound.run), null);
  assert.equal(await kit.artifacts.canRead(admin, loose), true, 'a run he may see binds it');
  assert.equal((await kit.artifacts.source(secondAdmin, sha))?.artifact.digest, loose.digest);
  assert.equal(await kit.artifacts.canRead(other, loose), false);
  await kit.authorizations.share(admin, bound.run, [other.id]);
  assert.ok(await kit.artifacts.sourceForRun(other, sha, bound.run));
  assert.equal(await kit.artifacts.source(other, sha), null, 'a member the run is shared with reads it in the run, as before');
  // Another upload of the same bytes by another member is not bound by it: it stays that member\'s own.
  const rival = await kit.artifacts.ingest({ ...upload(other, Buffer.from('synthetic loose upload')), origin: { upload: { session: 'sess-synthetic-2', message: null } } });
  assert.equal(await kit.artifacts.canRead(admin, rival), false);
  // The uploader's own sharing: bytes he put into the team space are the team's, so an administrator reads the upload too.
  await kit.store.put({
    kind: 'knowledge_space_source', schema: 'knowledge-space-source@1', provenance: 'declared',
    body: { space: 'team', path: '/', sha256: sha, artifact: loose.digest, size: loose.body.size, by: uploader.id, at: new Date().toISOString() },
    index: [{ key: 'knowledge.space.source_hash', value: sha }],
  });
  assert.equal(await kit.artifacts.canRead(admin, rival), false, 'the team space holds the bytes the uploader put there, not another member\'s upload of them');
});

test('a share covers the shared record only: other uploads of the same bytes stay private (B02 R[3], B04 R[3])', async (t) => {
  const { kit, admin, uploader: dave, other: bob, shared: carol } = await openArtifacts(t);
  const same = Buffer.from('shared synthetic bytes');
  const daveUpload = await kit.artifacts.ingest({ ...upload(dave, same), name: 'dave-private-name.txt', origin: { upload: { session: 'dave-session' } } });
  const bobUpload = await kit.artifacts.ingest({ ...upload(bob, same), name: 'bob.txt', origin: { upload: { session: 'bob-session' } } });
  await kit.authorizations.share(admin, artifactShareKey(bobUpload), [carol.id]);
  assert.equal(await kit.artifacts.canRead(carol, bobUpload), true);
  assert.equal(await kit.artifacts.canRead(carol, daveUpload), false);
  const seen = await kit.artifacts.readable(carol, sha256Hex(same));
  assert.equal(seen?.digest, bobUpload.digest);
  assert.equal((await kit.artifacts.text(carol, sha256Hex(same)))?.artifact.body.name, 'bob.txt');
  assert.equal(JSON.stringify(await kit.artifacts.source(carol, sha256Hex(same))).includes('dave'), false);
  assert.throws(() => artifactShareKey({ kind: 'run', digest: bobUpload.digest }), TypeError);
});

test('reads re-read the account: a disabled or demoted admin loses access at once', async (t) => {
  const { kit, admin } = await openArtifacts(t);
  // What the team reads (a connector read through the team's own resource): an upload is its uploader's, not the administrators' (B02 R[3]).
  const artifact = await kit.artifacts.ingest({ bytes: Buffer.from('synthetic team read for admins'), mediaType: 'text/plain', origin: { read: { object: 'plm:bug:synthetic-reread@1', resource: 'plm-team' } }, author: { user: null }, provenanceType: 'observed', visibility: { readers: [], admins: true, packs: [], shareable: false } });
  const second = await kit.principals.createUser(admin, '二号管理员', 'admin');
  const stale: Principal = { id: second.id, name: second.name, role: 'admin' };
  assert.equal(await kit.artifacts.canRead(stale, artifact), true);
  await kit.principals.setDisabled(admin, second.id, true);
  assert.equal(await kit.artifacts.canRead(stale, artifact), false);
  assert.equal(await kit.artifacts.readable(stale, artifact.body.sha256), null);
  assert.equal(await kit.artifacts.text(stale, artifact.body.sha256), null);
  assert.equal(await kit.artifacts.source(stale, artifact.body.sha256), null);
  await kit.principals.setDisabled(admin, second.id, false);
  await kit.principals.setRole(admin, second.id, 'user');
  assert.equal(await kit.artifacts.canRead(stale, artifact), false);
  // A user who claims the admin role is still a user.
  const claimed = await kit.principals.createUser(admin, '自称管理员');
  assert.equal(await kit.artifacts.canRead({ id: claimed.id, name: claimed.name, role: 'admin' }, artifact), false);
});

test('recorded bytes that went missing are reported as data loss, not as absent', async (t) => {
  const { kit, uploader } = await openArtifacts(t);
  const bytes = Buffer.from('合成的原件');
  const artifact = await kit.artifacts.ingest(upload(uploader, bytes));
  const sha = artifact.body.sha256;
  const directory = join(kit.dataDir, 'objects', sha.slice(0, 2));
  await chmod(directory, 0o700);
  await rm(join(directory, sha), { force: true });
  await assert.rejects(kit.artifacts.source(uploader, sha), IntegrityError);
  await assert.rejects(kit.artifacts.text(uploader, sha), IntegrityError);
  await assert.rejects(kit.artifacts.trustedBytes(sha), IntegrityError);
  await assert.rejects(kit.objects.get(sha), IntegrityError);
  assert.equal(await kit.objects.get(sha256Hex('never stored')), null);
});

test('an archive is accepted readable and its scan is the content scan, which looks for nothing (decision 161)', async (t) => {
  const { kit, uploader } = await openArtifacts(t);
  const archive = gzipSync(Buffer.from('notes\npassword=Synth3tic9x\n'));
  const artifact = await kit.artifacts.ingest({ ...upload(uploader, archive), mediaType: 'application/gzip' });
  assert.deepEqual(artifact.body.scan, { scanner: CONTENT_SCANNER, inspected: true, clean: true, findings: [], truncated: false });
  assert.equal(artifact.body.read_tier, 'model_readable');
});

test('visibility matrix (B02 R[3]); absent and forbidden are indistinguishable', async (t) => {
  const { kit, ...who } = await openArtifacts(t);
  const { admin, uploader, other, packUser, shared } = who;
  await kit.authorizations.assign(admin, packUser.id, 'case-review');
  const bytes = () => Buffer.from(`synthetic ${randomBytes(8).toString('hex')}`);
  // An ordinary upload is its uploader's own: an administrator reads it only when it is shared (decision 206, ruling of 2026-11-30).
  const runUpload = await kit.artifacts.ingest(upload(uploader, bytes()));
  const excerpt = await kit.artifacts.ingest(upload(uploader, bytes(), { admins: false, shareable: false }));
  const readIngest = (object: string, resource: string, visibility: typeof adminVis & { admins: boolean; packs: string[]; readers: string[] }) =>
    kit.artifacts.ingest({ bytes: bytes(), mediaType: 'text/plain', origin: { read: { object, resource } }, author: { user: null }, provenanceType: 'observed', visibility });
  const personalRead = await readIngest('plm:story:9001@2', 'plm-personal', { readers: [uploader.id], admins: false, packs: [], shareable: false });
  const packRead = await readIngest('build:catalog:synthetic-build@1', 'build-site', { readers: [], admins: true, packs: ['case-review'], shareable: false });
  // A share widens a shareable upload; a share of a connector read changes nothing.
  await kit.authorizations.share(admin, artifactShareKey(runUpload), [shared.id]);
  await kit.authorizations.share(admin, artifactShareKey(packRead), [shared.id]);
  const expected: Record<string, Record<string, boolean>> = {
    runUpload: { admin: false, uploader: true, other: false, packUser: false, shared: true },
    excerpt: { admin: false, uploader: true, other: false, packUser: false, shared: false },
    personalRead: { admin: false, uploader: true, other: false, packUser: false, shared: false },
    packRead: { admin: true, uploader: false, other: false, packUser: true, shared: false },
  };
  const artifacts = { runUpload, excerpt, personalRead, packRead };
  for (const [artifactName, row] of Object.entries(expected)) {
    for (const [personName, allowed] of Object.entries(row)) {
      const person = who[personName as keyof typeof who];
      const artifact = artifacts[artifactName as keyof typeof artifacts];
      assert.equal(await kit.artifacts.canRead(person, artifact), allowed, `${personName} reading ${artifactName}`);
      assert.equal((await kit.artifacts.readable(person, artifact.body.sha256))?.digest ?? null, allowed ? artifact.digest : null, `${personName} readable ${artifactName}`);
    }
  }
  // Removing the share or the assignment takes the access away again.
  await kit.authorizations.unshare(admin, artifactShareKey(runUpload), shared.id);
  await kit.authorizations.unassign(admin, packUser.id, 'case-review');
  assert.equal(await kit.artifacts.canRead(shared, runUpload), false);
  assert.equal(await kit.artifacts.canRead(packUser, packRead), false);
  // Forbidden and absent: the same null for readable() and text().
  const absent = sha256Hex('never stored');
  assert.equal(await kit.artifacts.readable(other, runUpload.body.sha256), null);
  assert.equal(await kit.artifacts.readable(other, absent), null);
  assert.equal(await kit.artifacts.text(other, runUpload.body.sha256), null);
  assert.equal(await kit.artifacts.text(other, absent), null);
  assert.equal(await kit.artifacts.readable(other, 'not-a-digest'), null);
});

test('text views strip NUL while the stored bytes stay intact', async (t) => {
  const { kit, uploader } = await openArtifacts(t);
  const bytes = Buffer.concat([Buffer.from('命令手册'), Buffer.from([0, 0]), Buffer.from(' 第二节'), Buffer.from([0])]);
  const artifact = await kit.artifacts.ingest(upload(uploader, bytes));
  const view = await kit.artifacts.text(uploader, artifact.body.sha256);
  assert.equal(view?.readable, true);
  assert.equal(view?.text, '命令手册 第二节');
  assert.equal(view?.truncated, false);
  const stored = Buffer.from((await kit.artifacts.source(uploader, artifact.body.sha256))?.bytes ?? []);
  assert.deepEqual(stored, bytes);
  assert.equal(stored.includes(0), true);
  const cut = await kit.artifacts.text(uploader, artifact.body.sha256, { maxBytes: 4 });
  assert.equal(cut?.text, '命');
  assert.equal(cut?.truncated, true);
});

test('ingest validates provenance, visibility rules and the size cap', async (t) => {
  const { kit, uploader } = await openArtifacts(t, { maxUploadBytes: 2048 });
  const good = upload(uploader, Buffer.from('ok'));
  await assert.rejects(kit.artifacts.ingest({ ...good, bytes: Buffer.alloc(2049, 0x61) }), LimitError);
  // generator@major as contracts Versioned: no leading-zero major, no upper case; object id longer than an index value fails before byte write.
  const badTypes: Record<string, unknown>[] = [
    { mediaType: 'not a type' }, { provenanceType: 'trusted' }, { readTier: 'public' }, { origin: {} },
    { origin: { upload: { session: null }, read: { object: 'a:b:c' } } }, { origin: { read: { object: 'not an object id' } } },
    ...['renderer@01', 'Renderer@1', 'renderer', '@1'].map((generator) => ({ origin: { generated: { generator, inputs: [] } } })),
    { visibility: { readers: ['someone'], admins: true, packs: [], shareable: false } },
    { visibility: { readers: [], admins: true, packs: ['Bad Pack'], shareable: false } },
    { author: { user: 'nobody' } }, { name: `bad${String.fromCharCode(10)}name` }, { capturedAt: 'yesterday' },
    { capturedAt: '+010000-01-01T00:00:00.000Z' },
    { origin: { read: { object: `sys:doc:${'x'.repeat(1000)}` } }, visibility: adminVis },
    { visibility: { readers: [uploader.id], admins: true, packs: Array.from({ length: 65 }, (_, index) => `pack-${index}`), shareable: false } },
  ];
  for (const patch of badTypes) await assert.rejects(kit.artifacts.ingest({ ...good, ...patch } as never), TypeError);
  await assert.rejects(kit.artifacts.ingest({ ...good, origin: { read: { object: 'plm:bug:1@1' } }, visibility: { ...adminVis, shareable: true } }), /never shareable/);
  await assert.rejects(kit.artifacts.ingest({ ...good, visibility: { readers: [uploader.id], admins: false, packs: [], shareable: true } }), /admins may read/);
  assert.deepEqual(await readdir(join(kit.dataDir, 'objects')), []);
  assert.equal((await kit.store.list({ kind: 'source_artifact' })).items.length, 0);
});

test('an exact uploader declaration is run-scoped, checks actual readers, and never lends a personal or foreign capture',async t=>{
 const kit=await openTestRecords({postgres});t.after(()=>kit.close());const {admin,uploader,other}=await people(kit);
 const artifact=await kit.artifacts.ingest({bytes:Buffer.from('synthetic declared run input'),mediaType:'text/plain',origin:{upload:{session:'synthetic-declaration'}},author:{user:uploader.id},provenanceType:'declared',visibility:{readers:[uploader.id],admins:false,packs:[],shareable:false}});
 assert.equal(await kit.artifacts.mayDeclareUpload(uploader,artifact.digest),true);assert.equal(await kit.artifacts.mayDeclareUpload(other,artifact.digest),false);
 const snapshot={...runRecord,run:'run_01arzte2b0dy6pj8cd4avj118q',runner:uploader.id,sources:[{role:'subject' as const,slot:'map',reference:'src:'+artifact.body.sha256,artifact:artifact.digest,upload_declaration:{by:uploader.id}}]};
 await kit.store.put({kind:'run',schema:'run@1',provenance:'declared',body:snapshot,index:[{key:'runs.id',value:snapshot.run}]});
 assert.equal(await kit.artifacts.source(admin,artifact.body.sha256),null);assert.ok(await kit.artifacts.sourceForRun(admin,artifact.body.sha256,snapshot.run));
 assert.equal(await kit.artifacts.sourceForRun(other,artifact.body.sha256,snapshot.run),null);
 await kit.authorizations.share(admin,snapshot.run,[other.id]);assert.ok(await kit.artifacts.sourceForRun(other,artifact.body.sha256,snapshot.run));assert.equal(await kit.artifacts.source(other,artifact.body.sha256),null);
 const foreign={...snapshot,run:'run_01arzte2b0dy6pj8cd4avj118r',runner:other.id};await kit.store.put({kind:'run',schema:'run@1',provenance:'declared',body:foreign,index:[{key:'runs.id',value:foreign.run}]});assert.equal(await kit.artifacts.sourceForRun(admin,artifact.body.sha256,foreign.run),null);
 const twin=await kit.artifacts.ingest({bytes:Buffer.from('synthetic declared run input'),mediaType:'text/plain',name:'synthetic-personal.txt',origin:{upload:{session:'synthetic-personal'}},author:{user:uploader.id},provenanceType:'declared',visibility:{readers:[uploader.id],admins:false,packs:[],shareable:false}});
 await kit.store.put({kind:'knowledge_space_source',schema:'knowledge-space-source@1',provenance:'declared',body:{space:uploader.id,path:'/',sha256:twin.body.sha256,artifact:twin.digest,size:twin.body.size,by:uploader.id,at:new Date().toISOString()},index:[{key:'knowledge.space.source_hash',value:twin.body.sha256}]});
 assert.equal(await kit.artifacts.mayDeclareUpload(uploader,twin.digest),false);
 const personal={...snapshot,run:'run_01arzte2b0dy6pj8cd4avj118s',sources:snapshot.sources.map(binding=>({...binding,artifact:twin.digest}))};await kit.store.put({kind:'run',schema:'run@1',provenance:'declared',body:personal,index:[{key:'runs.id',value:personal.run}]});
 assert.equal(await kit.artifacts.sourceForRun(admin,twin.body.sha256,personal.run,{record:twin.digest}),null);assert.ok(await kit.artifacts.sourceForRun(admin,artifact.body.sha256,snapshot.run,{record:artifact.digest}));
});
