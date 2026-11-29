import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../testing/postgres.ts';
import { openHarness, sandboxSkip, type Harness } from './testing/harness.ts';
import { standardDocument, toyMap } from './testing/mindmap.ts';
import { retiredVocabularyOf } from './old-pack.ts';
import { reviewPack, writePack } from './testing/packs.ts';
import { FROZEN_KNOWLEDGE_CONTRIBUTION } from '../../knowledge/testing/frozen/knowledge-contribution.ts';

// What a member gets from a pack version published before model 97 under the engine of model 97: a refusal that names the
// version and the next step, not a run whose every check is an error.

let pg: TemporaryPostgres;
let h: Harness;
const skip = await sandboxSkip();
before(async () => { pg = await startPostgres(); h = await openHarness(pg); });
after(async () => { await h?.close(); await pg?.stop(); });

const older = async (version: string, sample: Record<string, unknown>) => {
  const root = await mkdtemp(join(tmpdir(), 'older-pack-'));
  const spec = reviewPack();
  spec.version = version;
  spec.files['samples/positive/older.json'] = { json: { id: 'older', source: 'author', check: 'older', note: '合成', subject: {}, ...sample } };
  const dir = await writePack(root, spec);
  return { loaded: await h.workflows.add(dir), remove: () => rm(root, { recursive: true, force: true }) };
};

test('a pack version whose samples expect the retired verdict words is found by position, once for a digest', async () => {
  const { loaded, remove } = await older('9.9.1', { expect: [{ verdict: 'support', tier: 'blocking' }, { verdict: 'unknown', reason: 'missing_input' }] });
  try {
    assert.equal(retiredVocabularyOf(loaded), 'samples/positive/older.json 的 /expect/0/verdict 写着 support');
    let reads = 0;
    const counting = { ...loaded, readJson: (path: string) => { reads++; return loaded.readJson(path); } };
    assert.equal(retiredVocabularyOf(counting), 'samples/positive/older.json 的 /expect/0/verdict 写着 support');
    assert.equal(reads, 0, 'the answer for a digest is kept');
  } finally { await remove(); }
  assert.equal(retiredVocabularyOf(h.review), null, 'a pack of the current words is not one');
});

test('a pack that has only core interpreters works as it did, whatever its samples say: a frozen one still loads and is not one of the older packs', async () => {
  const frozen = await h.workflows.add(FROZEN_KNOWLEDGE_CONTRIBUTION.directory);
  assert.ok(frozen.checks.every(check => check.function === undefined), 'its checks are core interpreters');
  assert.ok(frozen.manifest.files.some(file => file.path.startsWith('samples/')), 'its samples are there');
  assert.equal(retiredVocabularyOf(frozen), null);
});

test('a range table that a check reads and that gives the retired verdict for an empty set makes the version one of the older packs', () => {
  const table = { checks: [{ threshold: { empty: 'refute' } }] };
  const held = { ...h.review, checks: [{ id: 'range', interpreter: 'range@1', table: 'tables/older-range.json', applies: 'item', judges: 'subject' }] as never, manifest: { ...h.review.manifest, files: [...h.review.manifest.files, { path: 'tables/older-range.json', sha256: 'c'.repeat(64), size: 1 }] }, readJson: (path: string) => (path === 'tables/older-range.json' ? table : h.review.readJson(path)) };
  assert.equal(retiredVocabularyOf(held), 'tables/older-range.json 的 /checks/0/threshold/empty 写着 refute');
  const unread = { ...held, checks: [] as never, pack: { ...h.review.pack, digest: 'd'.repeat(64) } };
  assert.equal(retiredVocabularyOf(unread), null, 'a table no check reads is not read');
});

test('starting a run on such a pack version is refused by name, with the next step, and opens no run', async () => {
  const { loaded, remove } = await older('9.9.2', { expect: [{ verdict: 'refute', code: 'toy-review.x', tier: 'blocking' }] });
  try {
    const before = (await h.kit.store.list({ kind: 'run', limit: 100 })).items.length;
    const answer = await h.service.startRun(h.alice, { pack: 'toy-review@' + loaded.pack.version, inputs: {} }, h.call('older-pack'));
    assert.equal(answer.call_result, 'error');
    assert.equal(answer.run, undefined);
    const error = answer.errors[0];
    assert.equal(error.code, 'SUBMISSION_SCHEMA_VIOLATION');
    assert.equal(error.path, '/pack');
    assert.match(error.message, /任务包 toy-review@9\.9\.2 是升级前发布的版本：samples\/positive\/older\.json 的 \/expect\/0\/verdict 写着 refute/);
    assert.match(error.message, /没有开运行/);
    assert.match(error.fix ?? '', /管理员载入这个任务包的新版本/);
    assert.equal((await h.kit.store.list({ kind: 'run', limit: 100 })).items.length, before, 'no run was opened');
  } finally { await remove(); }
});

test('a run started before, on a version that turns out to be one of the older words, is not asked for a result: the refusal names the run and says what to do', { skip }, async () => {
  const map = await h.upload(h.alice, toyMap(standardDocument()));
  const build = (await h.knowledge.builds('meadow'))[0];
  const started = await h.service.startRun(h.alice, { pack: 'toy-review@' + h.review.pack.version, product: 'Meadow', version: build.line, build: build.name, inputs: { map: { reference: map } } }, h.call('before-upgrade'));
  const run = started.run!;
  assert.ok(run, JSON.stringify(started.errors));
  const original = h.workflows.byDigest.bind(h.workflows);
  h.workflows.byDigest = async (digest: string) => {
    const loaded = await original(digest);
    if (loaded === null || digest !== run.pack_digest) return loaded;
    return { ...loaded, manifest: { ...loaded.manifest, files: [...loaded.manifest.files, { path: 'samples/negative/old.json', sha256: 'a'.repeat(64), size: 1 }] }, readJson: (path: string) => (path === 'samples/negative/old.json' ? { expect: [{ verdict: 'refute', code: 'toy-review.x' }] } : loaded.readJson(path)) };
  };
  try {
    const body = { run: run.run, model: 'synthetic', items: run.items.map(item => ({ item: item.id, handling: 'handled', slots: { findings: [] } })), cross_item: [{ epistemic: 'model_judgment', statement: '合成等级', grounds: [], code: 'draft_level', rank: 'P4' }] };
    const answer = await h.service.submitResult(h.alice, body, h.call('after-upgrade'));
    assert.equal(answer.acceptance, 'not_accepted');
    assert.equal(answer.errors[0].code, 'SUBMISSION_SCHEMA_VIOLATION');
    assert.match(answer.errors[0].message, new RegExp('任务包 ' + run.pack.replace('.', '\\.') + ' 是升级前发布的版本'));
    assert.match(answer.errors[0].message, new RegExp('运行 ' + run.run + ' 的这次提交没有核验'));
    assert.match(answer.errors[0].fix ?? '', /start_run 以本运行为 predecessor 开新修订/);
    assert.equal((await h.service.getRun(h.alice, run.run))!.latest, null, 'nothing was evaluated, and nothing of the run is rewritten');
  } finally { h.workflows.byDigest = original; }
});
