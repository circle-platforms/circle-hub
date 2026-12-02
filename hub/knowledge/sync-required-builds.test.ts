// A build asked for on demand is required of the sync plan from the first round (options.required_builds). The target only filters what
// the plan lists, so a build the plan would not list by its own rules (here: neither released nor the newest of its line and family, and
// nobody pinned it) was never produced, and the run was told there is no such build after every page had been read. The Hub compares and
// changes no name: which spellings name a build is the plan's (here, as a product pack declares what a device displays: the name, or the
// name with every "_" replaced by ".").
import assert from 'node:assert/strict';
import { after, before, test, type TestContext } from 'node:test';
import type { TemporaryPostgres } from '../testing/postgres.ts';
import { BASE_CATALOG, DEFAULT_SYNC, PLAN_SOURCE, catalogXml, listingPage, makeWorld, standardSite, startPostgres, type World } from './test-support.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

/**
 * The plan of the synthetic world made selective the way a product pack's plan is: it lists the released builds, the newest build of
 * each line and family and the base of every listed alias, and, of what the Hub requires, the builds whose name or whose device spelling
 * (the name with every "_" replaced by ".") equals a required name exactly. A listed build that is its own base also lists its device
 * spelling as a name-only alias. Its note says what it was asked for, so that a test can read what the plan received.
 */
const SELECTIVE_PLAN_SOURCE = `${PLAN_SOURCE.replace('export default function plan(', 'function listEvery(')}
export default function plan(input: any): unknown {
  const every: any = listEvery(input);
  const required: string[] = Array.isArray(input.options?.required_builds) ? input.options.required_builds.filter((name: unknown) => typeof name === 'string') : [];
  const device = (name: string): string => name.split('_').join('.');
  const newest = new Map<string, any>();
  for (const build of every.builds) {
    const best = newest.get(build.line + '/' + build.family);
    if (best === undefined || build.built_at > best.built_at) newest.set(build.line + '/' + build.family, build);
  }
  const chosen = new Set<string>();
  for (const build of every.builds) {
    if (build.released_at !== null || newest.get(build.line + '/' + build.family) === build || required.includes(build.name) || required.includes(device(build.name))) chosen.add(build.name);
  }
  for (const build of every.builds) if (chosen.has(build.name)) chosen.add(build.base);
  const builds: any[] = [];
  for (const build of every.builds) {
    if (!chosen.has(build.name)) continue;
    builds.push(build);
    if (build.base === build.name && device(build.name) !== build.name) builds.push({ ...build, name: device(build.name), base: build.name, sources: {} });
  }
  return { fetch: every.fetch, builds, done: every.done, note: 'required ' + JSON.stringify(required) };
}
`;

/** Neither released nor the newest build of line 1.2 (15 is released, 16 is the newest): no rule of the plan lists it but the requirement. */
const OLDER = 'Rel_ACME_1_2_14';
const OLDER_ON_DEVICE = 'Rel.ACME.1.2.14';
const asked = (...names: string[]): string => `required ${JSON.stringify(names)}`;
const namesOf = (report: { builds: Array<{ name: string }> }): string[] => report.builds.map((build) => build.name);

/** The synthetic site of the other tests, with the older build on the page of line 1.2 beside the released one and the newest. */
async function world(t: TestContext): Promise<World> {
  const w = await makeWorld(postgres, { pack: { functions: { 'plan.ts': SELECTIVE_PLAN_SOURCE } } });
  t.after(w.close);
  standardSite(w.external);
  w.external.set('site:page:rel_acme_1_2', {
    bytes: listingPage('rel_acme_1_2', [
      { name: OLDER, built: '2025-12-20 09:00:00', tree: true },
      { name: 'Rel_ACME_1_2_15', built: '2026-01-02 10:00:00', released: '2026-01-05', tree: true },
      { name: 'Rel_ACME_1_2_16', built: '2026-01-09 10:00:00', tree: true },
    ]),
    mediaType: 'text/html; charset=ISO-8859-1',
  });
  w.external.set(`site:tree:${OLDER}`, { bytes: catalogXml({ ...BASE_CATALOG, system: BASE_CATALOG.system.slice(0, 1) }), mediaType: 'application/xml' });
  return w;
}

/** What the plan wrote in each round, as the plan actions record it (the plan puts what it was asked for in its note). */
async function planNotes(w: World): Promise<string[]> {
  const rows = await w.kit.store.find<any>({ key: 'action.kind', value: 'parse', kind: 'action', limit: 100 });
  return rows.items.filter((row) => row.body.component === 'knowledge.sync@1' && typeof row.body.detail?.round === 'number').map((row) => row.body.detail.note);
}

test('a sync that asks for no build leaves the older build unlisted, which is what makes the requirement matter', async (t) => {
  const w = await world(t);
  const control = await w.knowledge.syncProduct(w.product, { includeUnreleased: true, dryRun: true });
  assert.equal(control.error, null);
  assert.equal(control.plan.note, asked());
  assert.ok(namesOf(control).includes('Rel_ACME_1_2_15') && namesOf(control).includes('Rel_ACME_1_2_16'), namesOf(control).join(','));
  assert.ok(!namesOf(control).includes(OLDER) && !namesOf(control).includes(OLDER_ON_DEVICE), namesOf(control).join(','));
});

test('an on-demand sync hands the plan the build it was asked for from the first round, and produces the build the plan then lists', async (t) => {
  const w = await world(t);
  const report = await w.knowledge.syncProduct(w.product, { includeUnreleased: true, targetBuilds: [OLDER_ON_DEVICE], onDemand: true });
  assert.equal(report.error, null, JSON.stringify(report));
  assert.ok(report.plan.rounds > 1);
  assert.equal(report.plan.note, asked(OLDER_ON_DEVICE));
  assert.deepEqual(await planNotes(w), Array.from({ length: report.plan.rounds }, () => asked(OLDER_ON_DEVICE)), 'every round was asked for it, the first one included');

  const row = report.builds.find((build) => build.name === OLDER);
  assert.equal(row?.outcome, 'produced', JSON.stringify(row));
  assert.equal(report.builds.find((build) => build.name === OLDER_ON_DEVICE)?.outcome, 'skipped');
  assert.equal(report.counts.produced, 1, JSON.stringify(report.builds.map((build) => [build.name, build.outcome])));
  const byDevice = await w.knowledge.resolveBuild(w.product.product.id, OLDER_ON_DEVICE);
  const byName = await w.knowledge.resolveBuild(w.product.product.id, OLDER);
  assert.ok(byName?.root, 'the build has its root');
  assert.deepEqual([byDevice?.base, byDevice?.root], [OLDER, byName.root]);
});

for (const [how, name] of [['by the spelling a device shows', OLDER_ON_DEVICE], ['by its name', OLDER]] as const) {
  test(`the reading a run starts finds the build asked for ${how}, though no other rule lists it`, async (t) => {
    const w = await world(t);
    const product = w.product.product.id;
    assert.equal(await w.knowledge.resolveBuild(product, name), null, 'the Hub knows nothing of the build yet');
    const result = await w.knowledge.ensureVersionReady!(product, { build: name }, w.user);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.ok(result.root?.root, 'the build has a root');
    assert.equal(result.root.root, (await w.knowledge.resolveBuild(product, OLDER))?.root);
    const notes = await planNotes(w);
    assert.ok(notes.length > 1 && notes.every((note) => note === asked(name)), notes.join(' | '));
  });
}

test('a name no page lists is not guessed: the reading ends without a build, as before', async (t) => {
  const w = await world(t);
  const product = w.product.product.id;
  const result = await w.knowledge.ensureVersionReady!(product, { build: 'Rel.ACME.1.2.99' }, w.user);
  assert.equal(result.ok, false);
  assert.equal(result.root, null);
  assert.equal(await w.knowledge.resolveBuild(product, 'Rel.ACME.1.2.99'), null);
  assert.equal(await w.knowledge.resolveBuild(product, OLDER), null, 'nothing else was produced for it');
  const notes = await planNotes(w);
  assert.ok(notes.length > 1 && notes.every((note) => note === asked('Rel.ACME.1.2.99')), notes.join(' | '));
});

test('the names go to the plan as they were asked: nothing is trimmed, folded or converted by the Hub', async (t) => {
  const w = await world(t);
  const report = await w.knowledge.syncProduct(w.product, { includeUnreleased: true, dryRun: true, targetBuilds: ['rel.acme.1.2.14', `${OLDER_ON_DEVICE} `, OLDER], onDemand: true });
  assert.equal(report.error, null);
  assert.equal(report.plan.note, asked(`${OLDER_ON_DEVICE} `, OLDER, 'rel.acme.1.2.14'), 'sorted by code unit, as they were asked');
  assert.ok(namesOf(report).includes(OLDER), 'the one exact name among them lists the build');
  const near = await w.knowledge.syncProduct(w.product, { includeUnreleased: true, dryRun: true, targetBuilds: ['rel.acme.1.2.14', `${OLDER_ON_DEVICE} `], onDemand: true });
  assert.ok(!namesOf(near).includes(OLDER) && !namesOf(near).includes(OLDER_ON_DEVICE), namesOf(near).join(','));
});

test('what an unfinished sync was asked for is kept in its checkpoint, so that the sync which goes on lists it too', async (t) => {
  const plan = `export default input => {
    const note = 'required ' + JSON.stringify(input.options.required_builds ?? []);
    return input.read['site:page:next'] ? { fetch: [], builds: [], done: true, note } : { fetch: ['site:page:next'], builds: [], done: false, note };
  };`;
  const w = await makeWorld(postgres, { pack: { functions: { 'plan.ts': plan }, declaration: { sync: { ...DEFAULT_SYNC, max_rounds: 1, max_reads: 1 } } } });
  t.after(w.close);
  for (const id of ['site:page:index', 'site:page:next']) w.external.set(id, { bytes: `<p>${id}</p>`, mediaType: 'text/html' });

  const first = await w.knowledge.syncProduct(w.product, { includeUnreleased: true, targetBuilds: [OLDER_ON_DEVICE], onDemand: true });
  assert.equal(first.plan.done, false);
  assert.equal(first.plan.note, asked(OLDER_ON_DEVICE));
  const second = await w.knowledge.syncProduct(w.product);
  assert.equal(second.plan.done, true, JSON.stringify(second));
  assert.equal(second.plan.note, asked(OLDER_ON_DEVICE), 'the sync that went on, with no build of its own to ask for, was still asked to list it');
});
