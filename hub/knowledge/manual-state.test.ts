// The manual of a version that is not there (step 15): the product pack declares which manuals each build has, a root made without
// any of them is asked of the system that holds them, and what the system answered is what is said (absent, published since, or unknown).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { ExternalRead, ExternalReadContext } from '../ports.ts';
import type { TemporaryPostgres } from '../testing/postgres.ts';
import { DEFAULT_PRODUCERS, makeWorld, standardSite, startPostgres, type World } from './test-support.ts';

let postgres: TemporaryPostgres;

before(async () => {
  postgres = await startPostgres();
});

after(async () => {
  await postgres?.stop();
});

const CLI = { id: 'cli-manual', title: '命令手册', function: { module: 'functions/cli-manual.ts' }, inputs: { cli: { external: 'manual:cli:{line}', optional: true } } };
const NOTHING = 'export default function cliManual(): unknown { return { entries: [], unplaced: [], warnings: [] }; }';

async function world(t: { after(fn: () => unknown): void }, declared: boolean): Promise<{ w: World; root: (name: string) => Promise<string> }> {
  const w = await makeWorld(postgres, { pack: declared ? { functions: { 'cli-manual.ts': NOTHING }, declaration: { producers: [...DEFAULT_PRODUCERS, CLI] } } : {} });
  t.after(w.close);
  standardSite(w.external);
  return {
    w,
    root: async (name) => {
      const found = (await w.knowledge.builds('acme')).find((build) => build.name === name)?.root;
      assert.ok(found, `the sync made no root for ${name}`);
      return found;
    },
  };
}

/** What a system holding the manuals says of an object that is not there: a determinate absence, not a failure. */
function absentOf(w: World, ids: ReadonlySet<string>): void {
  const base = w.external.read.bind(w.external);
  w.external.read = async (id: string, context: ExternalReadContext): Promise<ExternalRead> =>
    ids.has(id) ? { ok: true, id, revision: null, artifacts: [], manifest: 'synthetic', absent: { code: 'SOURCE_ABSENT', system: 'manual', object: id, observed_at: '2026-11-28T00:00:00.000Z' } } : base(id, context);
}

test('a root made without the manuals the pack declares says what the system answered for each of them', async (t) => {
  const { w, root } = await world(t, true);
  await w.knowledge.syncProduct(w.product);
  const build = 'Rel_ACME_1_2_15';
  const cut = await root(build);
  // Not asked of a system that cannot be reached: unknown stays unknown.
  const unknown = await w.knowledge.manualOf!('acme', cut, w.user);
  assert.deepEqual([unknown?.state, unknown?.build, unknown?.line, unknown?.asked.map((row) => [row.external, row.outcome])], ['unknown', build, '1.2', [['manual:cli:1.2', 'unavailable']]]);
  // The system says there is none.
  absentOf(w, new Set(['manual:cli:1.2']));
  const absent = await w.knowledge.manualOf!('acme', cut, w.user);
  assert.deepEqual([absent?.state, absent?.asked.map((row) => row.outcome)], ['absent', ['absent']]);
  // Published since the root was made: the root does not hold it, and the answer says that, not that it is missing.
  w.external.set('manual:cli:1.2', { bytes: '# 命令手册\n\n合成手册。', mediaType: 'text/markdown' });
  w.external.read = Object.getPrototypeOf(w.external).read.bind(w.external);
  const published = await w.knowledge.manualOf!('acme', cut, w.user);
  assert.deepEqual([published?.state, published?.asked.map((row) => row.outcome)], ['published', ['present']]);
});

test('a product that declares no manual, and a root that holds the manual, have nothing to say', async (t) => {
  const plain = await world(t, false);
  await plain.w.knowledge.syncProduct(plain.w.product);
  assert.equal(await plain.w.knowledge.manualOf!('acme', await plain.root('Rel_ACME_1_2_15'), plain.w.user), null);
  assert.equal(await plain.w.knowledge.manualOf!('nothing', await plain.root('Rel_ACME_1_2_15'), plain.w.user), null, 'a product that is not installed');
  assert.equal(await plain.w.knowledge.manualOf!('acme', 'f'.repeat(64), plain.w.user), null, 'a root that is not known');

  const held = await world(t, true);
  held.w.external.set('manual:cli:1.2', { bytes: '# 命令手册\n\n合成手册。', mediaType: 'text/markdown' });
  await held.w.knowledge.syncProduct(held.w.product);
  assert.equal(await held.w.knowledge.manualOf!('acme', await held.root('Rel_ACME_1_2_15'), held.w.user), null, 'the root was made from the manual');
});
