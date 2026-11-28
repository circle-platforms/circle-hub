// The impact view lists the cases that came into the feeding layer (a run read their document) at the command paths they use:
// the entries of a version difference are not only the entries of the two roots. Facts here are synthetic (build names, the
// product and its commands); the second half runs the real product pack on a temporary PostgreSQL, the first half the pure part.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ImpactView } from '../../contracts/src/views.ts';
import { createKnowledgeReader } from './api.ts';
import type { FeedingCut, KnowledgeStructureObject } from './feeding-types.ts';
import { assertLinearGrowth, describeGrowth } from '../testing/growth.ts';
import { startPostgres } from './test-support.ts';
import { world } from './testing/feeding-bounds-fixture.ts';
import { ImpactRefusal, fedCasesAtPaths, withFed } from './views.ts';

const H = (n: number): string => 'a'.repeat(60) + String(n).padStart(4, '0');
const ROOT = H(1);

function fedCase(n: number, over: Record<string, unknown> = {}): KnowledgeStructureObject {
  return {
    schema: 'fed-case@1', object: H(100 + n), product: 'acme', root: ROOT, path: null,
    source: { system: 'agile', document: 'DOC-' + n, element: 'element-' + n, revision: null, bytes: H(200 + n) },
    node_key: 'node-' + n, title: 'Synthetic case ' + n, autoid: 'AUTO-' + n, priority: 2,
    steps: [{ text: 'first step' }], expects: [{ text: 'expected result' }],
    commands: [{ path: '/commands/a/b' }], unparsed_steps: 0, document_lines: ['10.8'], ...over,
  } as KnowledgeStructureObject;
}

/** A cut holding these projections under ROOT: one record each, by the source that was read. */
function cutOf(rows: Array<{ body: KnowledgeStructureObject; record: string; source?: string }>): FeedingCut {
  const byObject = new Map<string, Map<string, { body: KnowledgeStructureObject; record: string; position: number }>>();
  rows.forEach(({ body, record, source }, position) => {
    const sources = byObject.get(body.object) ?? new Map();
    sources.set(source ?? JSON.stringify(body.source), { body, record, position });
    byObject.set(body.object, sources);
  });
  return { offset: null, objects: new Map(rows.map(({ body }) => [body.object, body])), casesByRoot: new Map([[ROOT, byObject]]), bindings: new Map(), retracted: new Set(), contradicted: new Set(), usages: [] };
}

test('a fed case is listed at each asked command path it uses, as one row named by its claim record', () => {
  const both = fedCase(1, { commands: [{ path: '/commands/a/b' }, { path: '/commands/c/d' }, { path: '/commands/c/d' }] });
  const other = fedCase(2, { commands: [{ path: '/commands/not/asked' }] });
  const none = fedCase(3, { commands: [] });
  const found = fedCasesAtPaths(ROOT, cutOf([{ body: both, record: H(301) }, { body: other, record: H(302) }, { body: none, record: H(303) }]), new Set(['/commands/a/b', '/commands/c/d']));
  assert.deepEqual([...found.objects.keys()], [H(301)], 'only the case that uses an asked path is kept');
  assert.deepEqual([...found.byPath.entries()], [['/commands/a/b', [H(301)]], ['/commands/c/d', [H(301)]]]);
  const row = found.row(H(301))!;
  assert.equal(found.row(H(302)), undefined, 'a record that is not listed has no row');
  assert.equal(found.row(H(301)), row, 'a row is built once');
  assert.equal(row.reference, 'rec:' + H(301), 'cited by the claim record, a ground a run can use');
  assert.equal(row.content.kind, 'case');
  assert.deepEqual([row.content.data.autoid, row.content.data.priority, row.content.data.document, row.content.data.node, row.content.data.title], ['AUTO-1', 2, 'DOC-1', 'node-1', 'Synthetic case 1']);
  assert.deepEqual([found.unattributed, found.conflicting], [0, 0]);
});

test('the same content read from two documents is two rows, the same source read twice is one', () => {
  const first = fedCase(1);
  const second = fedCase(1, { source: { system: 'agile', document: 'DOC-OTHER', element: 'element-1', revision: null, bytes: H(250) } });
  const found = fedCasesAtPaths(ROOT, cutOf([
    { body: first, record: H(301), source: 'read one' },
    { body: first, record: H(302), source: 'read one' },
    { body: second, record: H(303), source: 'read two' },
  ]), new Set(['/commands/a/b']));
  assert.deepEqual([...found.objects.keys()].sort(), [H(302), H(303)].sort(), 'the later record of one source stands, the other source keeps its own');
  assert.deepEqual(found.byPath.get('/commands/a/b')!.slice().sort(), [H(302), H(303)].sort());
});

test('a case whose steps are not all parsed commands, or whose document names several lines, is counted and listed nowhere', () => {
  const unparsed = fedCase(1, { unparsed_steps: 2 });
  const legacy = fedCase(2, { unparsed_steps: undefined });
  const lines = fedCase(3, { document_lines: ['10.8', '10.9'] });
  const found = fedCasesAtPaths(ROOT, cutOf([
    { body: unparsed, record: H(301), source: 'a' },
    { body: unparsed, record: H(302), source: 'b' },
    { body: legacy, record: H(303) },
    { body: lines, record: H(304) },
    { body: fedCase(4), record: H(305) },
  ]), new Set(['/commands/a/b']));
  assert.deepEqual([...found.objects.keys()], [H(305)], 'what cannot be placed is not listed at an asked path');
  assert.equal(found.unattributed, 2, 'two distinct cases (the two sources of one count once): the commands they use are unknown');
  assert.equal(found.conflicting, 1);
});

test('a case that has no claim record to cite is refused when it would be listed, never listed without a ground', () => {
  const legacy: FeedingCut = { offset: null, objects: new Map([[H(101), fedCase(1)]]), bindings: new Map(), retracted: new Set(), contradicted: new Set(), usages: [] };
  assert.throws(() => fedCasesAtPaths(ROOT, legacy, new Set(['/commands/a/b'])), (error: unknown) => error instanceof ImpactRefusal && /可引用记录/.test((error as Error).message));
  assert.deepEqual([...fedCasesAtPaths(ROOT, legacy, new Set(['/commands/else'])).objects.keys()], [], 'a case that uses no asked path needs no ground');
});

test('fed cases join the cases of a path in digest order, and a path without any leaves the list as it was', () => {
  const found = fedCasesAtPaths(ROOT, cutOf([{ body: fedCase(1), record: H(399) }, { body: fedCase(2), record: H(301) }]), new Set(['/commands/a/b']));
  assert.deepEqual(withFed([H(350)], found, '/commands/a/b'), [H(301), H(350), H(399)]);
  const same = [H(2), H(1)];
  assert.equal(withFed(same, found, '/commands/else'), same);
  assert.equal(withFed(same, null, '/commands/a/b'), same);
});

test('looking the fed cases of a root up grows linearly with their number, whatever share uses an asked path', () => {
  const asked = new Set(['/commands/a/b']);
  const sized = (count: number): FeedingCut => cutOf(Array.from({ length: count }, (_, n) => ({ body: fedCase(n, { commands: [{ path: n % 3 === 0 ? '/commands/a/b' : '/commands/x/' + (n % 50) }] }), record: H(1000 + n) })));
  const growth = assertLinearGrowth('fed cases of a root', sized, (cut) => fedCasesAtPaths(ROOT, cut, asked), { small: 5_000 });
  assert.ok(growth.ratio > 0, describeGrowth('fed cases of a root', growth));
});

// ---------------------------------------------------------------- the real product pack, on a temporary PostgreSQL

const SHOW = '<commands><menu name="system"><item name="show"><arguments/></item></menu></commands>';
const STATUS = '<commands><menu name="system"><item name="status"><arguments/></item></menu></commands>';
const SHOW_AND_STATUS = '<commands><menu name="system"><item name="show"><arguments/></item><item name="status"><arguments/></item></menu></commands>';
const FIELDS = 'autoid,document,node,title';

type Fixture = Awaited<ReturnType<typeof world>>;

/** A build of another version line (no seedling there) whose command tree is this one. */
async function addBuild(w: Fixture, name: string, tree: string) {
  w.external.set('site:tree:' + name, { bytes: tree, mediaType: 'application/xml' });
  const produced = await w.knowledge.produceTree({ product: w.product, build: { name, base: name, family: 'FAMX', line: '11.0.0', platform: 'zx-u', built_at: null, released_at: null, root: null, sources: { tree: 'site:tree:' + name } }, by: w.admin });
  assert.ok(produced.ok && produced.root, produced.reason ?? '');
  return produced;
}

async function impact(w: Fixture, id: string, principal = w.user): Promise<ImpactView> {
  const read = await createKnowledgeReader(w.knowledge).read(id, { principal, run: null, purpose: 'Synthetic fed-case impact test' });
  assert.ok(read.ok, read.ok ? '' : read.reason);
  const original = read.artifacts.find((item) => item.name === 'original');
  assert.ok(original);
  const source = await w.kit.artifacts.source(principal, original.artifact.body.sha256, { consumer: 'function' });
  assert.ok(source?.bytes);
  return ImpactView.parse(JSON.parse(new TextDecoder().decode(source.bytes)));
}

test('the cases a run read are listed under the removed command of the earlier build, with title, number and a record to cite', async (t) => {
  const pg = await startPostgres();
  t.after(() => pg.stop());
  const w = await world(pg, false, undefined, SHOW);
  t.after(() => w.close());
  const received = await w.knowledge.feeding!.observeSource(w.user, w.document.body.sha256, w.scope);
  assert.equal(received.objects.length, 40, JSON.stringify(received.pending));
  await addBuild(w, 'Rel_FAMX-zx-u_11_0_1_1', STATUS);

  const view = await impact(w, `knowledge:impact:famx:${w.name}..Rel_FAMX-zx-u_11_0_1_1?changed=definition&attached=case&attached_fields=${FIELDS}`);
  assert.deepEqual(view.changes.map((row) => [row.path, row.change]), [['/commands/system/show', 'removed'], ['/commands/system/status', 'added']]);
  assert.deepEqual(view.placements.map((row) => [row.path, row.from.length, row.to.length]), [['/commands/system/show', 40, 0]]);
  assert.equal(view.totals.attached_from, 40);
  assert.equal(view.totals.attached_to, 0);
  assert.equal(view.truncated, false);
  const listed = view.placements[0]!.from.map((digest) => view.entries[digest]!);
  assert.equal(listed.length, 40);
  for (const entry of listed) {
    assert.equal(entry.kind, 'case');
    assert.equal(entry.reference, 'rec:' + entry.entry, 'a fed case is cited by its claim record');
    assert.deepEqual(Object.keys(entry.data).sort(), ['autoid', 'document', 'node', 'title'], 'attached_fields leaves only what was asked');
    assert.equal(entry.statement, '');
    assert.ok(await w.knowledge.feeding!.readRecord(entry.entry, w.user), 'the record the entry cites is one the reader can read');
  }
  assert.deepEqual(listed.map((entry) => entry.data.autoid).sort(), Array.from({ length: 40 }, (_, i) => 'SYN-' + i).sort());
  assert.ok(listed.every((entry) => entry.data.document === 'SYN-DOC' && typeof entry.data.title === 'string' && typeof entry.data.node === 'string'));
});

test('the cases of a later seedling build are listed on the later side of the paths that differ', async (t) => {
  const pg = await startPostgres();
  t.after(() => pg.stop());
  const w = await world(pg, false, undefined, SHOW);
  t.after(() => w.close());
  await w.knowledge.feeding!.observeSource(w.user, w.document.body.sha256, w.scope);
  await addBuild(w, 'Rel_FAMX-zx-u_11_0_1_1', STATUS);

  const view = await impact(w, `knowledge:impact:famx:Rel_FAMX-zx-u_11_0_1_1..${w.name}?changed=definition&attached=case&attached_fields=${FIELDS}`);
  assert.deepEqual(view.placements.map((row) => [row.path, row.from.length, row.to.length]), [['/commands/system/show', 0, 40]]);
  assert.deepEqual([view.totals.attached_from, view.totals.attached_to], [0, 40]);
  for (const digest of view.placements[0]!.to) assert.equal(view.entries[digest]!.reference, 'rec:' + digest);
});

test('the cases of the earlier build are listed at a path whose definition changed, and at no path that was only added', async (t) => {
  const pg = await startPostgres();
  t.after(() => pg.stop());
  const w = await world(pg, false, undefined, SHOW);
  t.after(() => w.close());
  await w.knowledge.feeding!.observeSource(w.user, w.document.body.sha256, w.scope);
  await addBuild(w, 'Rel_FAMX-zx-u_11_0_1_1', SHOW_AND_STATUS);

  const view = await impact(w, `knowledge:impact:famx:${w.name}..Rel_FAMX-zx-u_11_0_1_1?changed=definition&attached=case&attached_fields=${FIELDS}`);
  assert.deepEqual(view.changes.map((row) => [row.path, row.change]), [['/commands/system/show', 'modified'], ['/commands/system/status', 'added']]);
  assert.deepEqual(view.placements.map((row) => [row.path, row.from.length, row.to.length]), [['/commands/system/show', 40, 0]], 'the cases use show, and nothing earlier uses the added status');
  assert.deepEqual([view.totals.attached_from, view.totals.attached_to], [40, 0]);
});

test('a fed case left out for a credential hit takes only itself out, and the note cites it by its claim record', async (t) => {
  const pg = await startPostgres();
  t.after(() => pg.stop());
  const w = await world(pg, false, undefined, SHOW);
  t.after(() => w.close());
  const layer = w.knowledge.feeding!;
  await layer.observeSource(w.user, w.document.body.sha256, w.scope);
  const to = await addBuild(w, 'Rel_FAMX-zx-u_11_0_1_1', STATUS);
  const from = { build: w.name, root: w.root.root, composition: w.root.composition, seedling: true };
  const later = { build: 'Rel_FAMX-zx-u_11_0_1_1', root: to.root as string, composition: to.composition as string };
  const feeding = { context: undefined, cut: await layer.cut('famx', null, w.user), identity: null };
  const impactWith = (exclude: ReadonlySet<string>) => w.knowledge.views.impact('famx', from, later, ['definition'], ['case'], ['autoid', 'document', 'node', 'title'], null, exclude, null, undefined, undefined, true, feeding);

  const whole = await impactWith(new Set());
  const digests = whole.placements[0]!.from;
  assert.equal(digests.length, 40);
  const held = digests[7]!;
  const view = await impactWith(new Set([held]));
  assert.deepEqual(view.placements[0]!.from, digests.filter((digest) => digest !== held), 'only the flagged case is out of the list');
  assert.equal(view.entries[held], undefined);
  assert.equal(view.truncated, true, 'something is left out, and the view says so');
  assert.equal(view.totals.attached_from, 40, 'the totals still count every case');
  assert.ok(view.notes.some((note) => /凭据扫描命中/.test(note) && note.includes('rec:' + held)), 'the left-out case is named by the claim record that cites it: ' + view.notes.join(' | '));
});

test('the cases a run read are the reader\'s: another account that may read the product is not given them', async (t) => {
  const pg = await startPostgres();
  t.after(() => pg.stop());
  const w = await world(pg, false, undefined, SHOW);
  t.after(() => w.close());
  await w.knowledge.feeding!.observeSource(w.user, w.document.body.sha256, w.scope);
  await addBuild(w, 'Rel_FAMX-zx-u_11_0_1_1', STATUS);
  w.packs.readers.set(w.outsider.id, new Set([w.product.product.id]));

  const id = `knowledge:impact:famx:${w.name}..Rel_FAMX-zx-u_11_0_1_1?changed=definition&attached=case&attached_fields=${FIELDS}`;
  assert.equal((await impact(w, id, w.outsider)).totals.attached_from, 0);
  assert.equal((await impact(w, id, w.user)).totals.attached_from, 40);
  assert.equal((await impact(w, id, w.admin)).totals.attached_from, 40, 'an administrator reads what the reader read');
});
