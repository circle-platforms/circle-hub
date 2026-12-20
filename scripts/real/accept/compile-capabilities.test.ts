import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { COMMAND_CATALOG, CONTRACT_DOC, MANIFEST_DOC, PROFILE_DOC } from '../../../packs/workflow/case-compile/functions/test-support.ts';
import { entry, profileDocument } from '../../../packs/workflow/case-compile/testing/runtime.ts';
import { signTypedRuntime } from '../../../packs/workflow/case-compile/testing/typed-fixtures.ts';
import { cellFixture } from '../../../packs/workflow/case-compile/testing/blocks.ts';
import { compileCapabilities } from './compile-capabilities.ts';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const ROOT = 'f'.repeat(64), COMPOSITION = 'c'.repeat(64);
const ID = '990000000000000041', NEXT = '990000000000000042', OTHER = '990000000000000043';
const map = (label: string, rows: unknown[]) => JSON.stringify({ root: { data: { id: 'head', text: label }, children: rows } });
const node = (name: string, autoid: string | null, action: string, fields = {}) => ({
  data: { id: name, text: 'Private synthetic heading', priority: 2, resource: ['test'], ...fields, ...(autoid === null ? {} : { autoid }) },
  children: [{ data: { id: name + '-step', text: action }, children: [{ data: { id: name + '-expect', text: 'synthetic outcome' }, children: [] }] }],
});
const line = 'widget health interval 60';
const original = map('Private synthetic directory', [
  node('a', ID, line), node('b', NEXT, 'not a command ' + line, { execution_context: { segment: 'area-one', identity: 'observer' } }),
  node('c', null, 'unmapped', { execution_context: { segment: 'only' } }), node('d', 'bad-autoid', 'unknown'),
]);
const extra = map('Another private directory', [node('e', OTHER, line)]);
const indexed = (doc: string, key: string, id: string, module: string) => ({
  kind: 'case', data: { source_sha256: sha(doc), case_location: 'src:' + sha(doc) + '/kityminder@1/n/' + key, autoid: id, module },
});
async function scratch(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'compile-inventory-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
async function download(dir: string, opts: { product?: string; module?: string | null; tagged?: boolean; build?: string; subject?: string; credential?: boolean; contract?: unknown; profile?: unknown; inventory?: unknown } = {}) {
  const run = 'run_0123456789abcdefghijklmnop';
  const source = opts.subject ?? original;
  await mkdir(join(dir, 'sources'), { recursive: true });
  await mkdir(join(dir, 'knowledge'));
  const sources = [];
  for (const [slot, raw] of Object.entries({ subject: source, contract: JSON.stringify(opts.contract ?? CONTRACT_DOC), inventory: JSON.stringify(opts.inventory ?? MANIFEST_DOC), profile: JSON.stringify(opts.profile ?? PROFILE_DOC) })) {
    const file = 'sources/' + slot + '.json';
    await writeFile(join(dir, file), raw);
    sources.push({ slot, reference: 'src:' + sha(raw), sha256: sha(raw), file });
  }
  await writeFile(join(dir,'sources.json'), JSON.stringify(sources));
  const policy = { ...COMMAND_CATALOG.policy, ...(opts.credential ? { credentials: [{ command_prefix: '/commands/widget/health/interval', parameter: 0, source: 'synthetic secret' }] } : {}) };
  await writeFile(join(dir, 'run.json'), JSON.stringify({
    run, pack: 'case-compile@3.0.0', product: opts.product ?? 'synthetic-product', parameters: opts.tagged ? { case_rule: 'tagged' } : {}, version: 'synthetic-line', build: opts.build ?? 'synthetic-build',
    root: ROOT, command_policy: policy, sources, groups: [{ kind: 'case-compile', bed: 'bed-a' }],
    target_basis: [{ field: 'product', value: opts.product ?? 'synthetic-product' }, { field: 'version', value: 'synthetic-line' },
      { field: 'build', value: opts.build ?? 'synthetic-build', line: 'synthetic-line', root: ROOT, composition: COMPOSITION }].map(data => ({
        statement: { data }, qualifier: { epistemic: 'verified' }, validity: { status: 'valid' },
      })),
    items: [{ location: 'src:' + sha(source) + '/kityminder@1/n/a', fields: { autoid: ID } }],
  }));
  const cases = [...(opts.module === null ? [] : [indexed(source, 'a', ID, opts.module ?? 'Declared module'), indexed(source, 'a', ID, opts.module ?? 'Declared module')]),
    indexed(source, 'b', NEXT, 'Conflicting'), indexed(source, 'b', NEXT, 'Another'), indexed(extra, 'e', OTHER, 'Extra module')];
  const entries = (path: string, values: unknown[]) => ({
    path, children: [], reference: 'tree:' + ROOT + path,
    entries: values.map((value, i) => ({ entry: sha(String(i)), reference: 'tree:' + ROOT + path + '@' + sha(String(i)), ...value as object })),
  });
  const nodes = [entries('/', cases), entries('/commands/widget/health/interval', [{kind:'definition', data:COMMAND_CATALOG.entries[0]}])];
  const head = { schema: 'run-knowledge@1', root: ROOT, run, composition: COMPOSITION, nodes: nodes.length, entries: cases.length + 1 };
  const content = [head, ...nodes].map(v => JSON.stringify(v)).join('\n') + '\n';
  await writeFile(join(dir,'knowledge','nodes.jsonl'), content);
  await writeFile(join(dir,'knowledge','index.json'), JSON.stringify({ ...head, sha256: sha(content) }));
}

test('inventory reads the full map, preserves unknowns, and joins only matching indexed originals in each build', async t => {
  const base = await scratch(t), first = join(base,'one'), second = join(base,'two'), source = join(base,'maps');
  await download(first);
  await download(second, {build:'alternate',credential:true});
  await mkdir(source);
  await writeFile(join(source,'map-1.json'), extra);
  await writeFile(join(source,'map-2.json'), map('irrelevant', [node('e', OTHER, line)]));
  const all = await compileCapabilities([first, first, second], [source]);
  assert.equal(all.invalid_directories, 0);
  assert.equal(all.unlinked_maps, 1);
  assert.equal(all.snapshots.length, 2);
  const [one, two] = all.snapshots;
  assert.equal(one.run_sha256.length, 1);
  assert.equal(one.product_sha256, sha('synthetic-product'));
  assert.equal(one.cases, 5);
  assert.equal(one.documents, 2);
  assert.equal(one.selected, 1);
  assert.equal(one.unmatched_selected, 0);
  assert.equal(one.indexed_cases, 3);
  assert.equal(one.conflicting_module, 1);
  assert.equal(one.missing_module, 2);
  assert.equal(one.missing_autoid, 1);
  assert.equal(one.malformed_autoid, 1);
  assert.equal(one.author_paths.length, 2);
  assert.deepEqual(one.modules.map(x=>x.module_sha256).sort(),[sha('Declared module'),sha('Extra module')].sort());
  assert.ok(one.modules.every(m => m.unique_cases === 1));
  assert.equal(one.context_no_matching_session, 1);
  assert.equal(one.context_conflict, 1);
  assert.equal(one.context_undeclared, 3);
  assert.equal(one.exact_command_lines, 2);
  assert.equal(one.unknown_action_lines, 3);
  assert.equal(one.method_candidates, 2);
  assert.equal(one.credential_lines, 0);
  assert.equal(two.credential_lines, 2);
  // The owner's answer of 2026-12-20 (item 8): a position declared as a password sets no line apart, the lines are method candidates as they are without the declaration.
  assert.equal(two.method_candidates, one.method_candidates);
  for (const secret of ['Private', 'synthetic-product', 'Declared module', 'area-one', ID, NEXT, OTHER, line, base]) assert.ok(!JSON.stringify(all).includes(secret));
});
test('a missing declaration does not count as a method, and a mismatched artifact cannot substantiate a snapshot', async t => {
  const base = await scratch(t);
  await download(base,{profile:{}});
  const partial = (await compileCapabilities([base])).snapshots[0];
  assert.equal(partial.environment, null);
  assert.equal(partial.cases, 4);
  assert.equal(partial.unmatched_indexed_cases, 1);
  assert.equal(partial.method_candidates, 0);
  assert.equal(partial.context_unknown, 1);
  for (const file of ['sources/profile.json','knowledge/nodes.jsonl']) {
    const bad = await scratch(t);
    await download(bad);
    await writeFile(join(bad,file),'{}');
    const report = await compileCapabilities([bad]);
    assert.equal(report.invalid_directories, 1);
    assert.equal(report.snapshots.length, 0);
  }
});

test('managed sessions match explicit inherited identity and register access requires the published cell value policy', async t => {
  const base = await scratch(t), managed = join(base, 'managed'), cells = join(base, 'cells'), closed = join(base, 'closed');
  const required = { segment: 'area-one', identity: 'observer' };
  const session = { ...required, id: 'synthetic-context', object: 'widget-seat', method: 'managed' };
  const doc = structuredClone(CONTRACT_DOC), source = 'src:' + 'd'.repeat(64) + '/json@1/p';
  doc.types.context = { declaration: { name: 'context', catalog_type: 'enum', declaration: source + '/types/context', grammar: 'runtime-contract@2' }, values: [session.id] };
  doc.roles.execution_context = { source: source + '/roles/execution_context' };
  doc.effects.effect_0.roles.push('execution_context');
  doc.entries.push({
    ...entry(session.object, session.method, [
      { name: 'line', kind: 'positional_only', required: true, default: null },
      { name: 'context', kind: 'keyword_only', required: true, default: null },
    ]),
    typed_authority: { source: source + '/methods/managed', parameters: { line: { type: 'text', role: 'device_cli' }, context: { type: 'context', role: 'execution_context' } }, effects: ['effect_0'] },
  });
  const contract = signTypedRuntime(doc), originalProfile = profileDocument(contract);
  const method = { object: session.object, method: session.method, parameters: { line: 'device_cli', context: 'execution_context' } };
  const profile = { ...originalProfile, allowed: [...originalProfile.allowed, method], execution_contexts: [session] };
  const subject = map('author', [{ data: { id: 'parent', text: 'parent', execution_context: required }, children: [node('a', ID, line)] }]);
  await download(managed, { contract, profile, subject });
  const fixture = cellFixture(), cellDoc = structuredClone(fixture.contractDoc);
  const selector = cellDoc.entries.find((e: Record<string,unknown>) => e.f === 'table_cell');
  selector.cell_effect = { device_calls: false, value_policy: { schema: 'ascii-cell-value@1', characters: 'abc.-0123456789', min_length: 1, max_length: 128 } };
  const cellContract = signTypedRuntime(cellDoc);
  const offered = structuredClone(fixture.profileDoc);
  offered.workbook.template = profileDocument(cellContract).workbook.template;
  await download(cells, { contract: cellContract, profile: offered, inventory: fixture.inventory });
  await download(closed, { contract: cellContract, inventory: fixture.inventory, profile: {
    ...offered, allowed: offered.allowed.filter((v: Record<string, unknown>) => v.method !== 'table_cell'), unopened: [{ object: 'device0', method: 'table_cell' }],
  } });
  const pending = join(base, 'pending'), contradictory = join(base, 'contradictory');
  await download(pending, { contract: cellContract, inventory: fixture.inventory, profile: {
    ...offered, allowed: offered.allowed.filter((v: Record<string, unknown>) => v.method !== 'table_cell'), unopened: [],
  } });
  await download(contradictory, { contract: cellContract, inventory: fixture.inventory, profile: {
    ...offered, unopened: [{ object: 'device0', method: 'table_cell' }],
  } });
  const report = await compileCapabilities([managed, cells, closed, pending, contradictory]);
  assert.equal(report.invalid_directories, 0);
  const [one, two, three] = report.snapshots;
  assert.equal(one.context_matched, 1);
  assert.equal(one.method_candidates, 1);
  assert.equal(two.environment?.cell_methods_open, 1);
  assert.equal(three.environment?.cell_methods_open, 0);
  assert.equal(three.environment?.cell_methods_unopened_candidates, 1);
  assert.equal(three.environment?.cell_methods_unclassified_candidates, 0);
  assert.equal(report.snapshots[3].environment?.cell_method_declarations, 1);
  assert.equal(report.snapshots[3].environment?.cell_methods_unclassified_candidates, 1);
  assert.equal(report.snapshots[3].environment?.cell_methods_unopened_candidates, 0);
  assert.equal(report.snapshots[3].environment?.cell_methods_open, 0);
  assert.equal(report.snapshots[4].environment?.cell_method_conflicts, 1);
  assert.equal(report.snapshots[4].environment?.cell_methods_open, 0);
});

test('all 156 original cases remain visible when one case was selected and an identifier repeats', async t => {
  const dir = await scratch(t);
  const subject = map('synthetic', Array.from({ length: 156 }, (_, i) =>
    node(i === 0 ? 'a' : 'node' + i, i === 0 ? ID : i < 3 ? NEXT : String(990000000000001000n + BigInt(i)), line)));
  await download(dir, { subject });
  const { snapshots: [row], products: [product] } = await compileCapabilities([dir]);
  assert.equal(product.distinct_autoids, 155);
  assert.equal(product.duplicate_autoids_within_document, 1);
  assert.equal(product.valid_unique_autoids, 154);
  assert.equal(product.target_100_input_upper_bound, 100);
  assert.equal(product.target_100_input_shortfall, 0);
  assert.equal(row.cases, 156);
  assert.equal(row.selected, 1);
  assert.equal(row.unique_cases, 155);
  assert.equal(row.duplicate_autoid, 2);
  assert.equal(row.exact_command_lines, 156);
  assert.equal(row.author_paths[0].cases, 156);
  assert.equal(row.missing_module + row.mismatched_index + row.modules.reduce((n, m) => n + m.cases, 0), 156);
});

test('five exports of four documents count a shared autoid once without resolving conflicting cases or modules', async t => {
  const base = await scratch(t);
  const directories = ['A', 'B', 'C', 'D', 'E'].map(key => join(base, key));
  const a = node('a', ID, line), b = node('b', NEXT, line);
  const same = map('root', [a, b]);
  await download(directories[0], { subject: same });
  await download(directories[1], { subject: same, build: 'another-build' });
  await download(directories[2], { subject: map('root', [a, b, node('e', OTHER, line)]) });
  await download(directories[3], { subject: map('root', [node('a', ID, line + ' changed'), node('bad', 'bad-id', line)]), module: 'other module' });
  await download(directories[4], { subject: map('root', [a, node('none', null, line), node('excluded', '990000000000000044', line, { auto:'NO' })]) });
  const report = await compileCapabilities(directories);
  const [product] = report.products;
  assert.equal(product.input_directories, 5);
  assert.equal(product.distinct_subjects, 4);
  assert.equal(product.repeated_subjects, 1);
  assert.equal(product.distinct_case_locations, 10);
  assert.equal(product.case_locations_with_module, 4);
  assert.equal(product.case_locations_without_unique_module, 6);
  assert.equal(product.repeated_snapshot_cases, 2);
  assert.equal(product.autoids_in_multiple_documents, 2);
  assert.equal(product.repeated_autoids, 2);
  assert.equal(product.conflicting_autoids, 1);
  assert.equal(product.valid_unique_autoids, 3);
  assert.equal(product.valid_selected_autoids, 1);
  assert.equal(product.valid_autoids_without_conflicts, 2);
  assert.equal(product.unambiguous_eligible_autoids, 2);
  assert.equal(product.target_100_input_upper_bound, 3);
  assert.equal(product.target_100_input_shortfall, 97);
  assert.equal(product.valid_autoids_with_module, 0);
  assert.equal(product.valid_autoids_conflicting_module, 2);
  assert.equal(product.valid_autoids_missing_module, 1);
  assert.deepEqual((await compileCapabilities([...directories].reverse())).products, report.products);
  for (const secret of [ID, NEXT, OTHER, 'bad-id', 'other module', 'another-build', line]) assert.ok(!JSON.stringify(report).includes(secret));
});

test('a different product never fills an input gap and an absent module on a later root stays unresolved', async t => {
  const root = await scratch(t), dirs = ['a','b','c'].map(name => join(root, name));
  const subject = map('same', [node('a', ID, line), node('b', NEXT, line, { resource: [] })]);
  await download(dirs[0], { subject });
  await download(dirs[1], { subject, module: null, build: 'new' });
  await download(dirs[2], { subject, product: 'second-product', tagged: true });
  const report = await compileCapabilities(dirs);
  const first = report.products.find(p => p.product_sha256 === sha('synthetic-product'))!;
  const second = report.products.find(p => p.product_sha256 === sha('second-product'))!;
  assert.equal(first.target_100_input_upper_bound, 2);
  assert.equal(first.valid_autoids_missing_module, 1);
  assert.equal(first.valid_autoids_conflicting_module, 1);
  assert.equal(second.target_100_input_upper_bound, 1);
  assert.equal(second.valid_autoids_with_module, 1);
  assert.deepEqual(second.modules, [{ module_sha256: sha('Declared module'), unique_cases: 1 }]);
});

test('an absent profile leaves input validity unknown', async t => {
  const dir = await scratch(t);
  await download(dir, { profile: {}, subject: map('root', [node('a', ID, line)]) });
  const [product] = (await compileCapabilities([dir])).products;
  assert.equal(product.valid_unique_autoids, 0);
  assert.equal(product.unknown_autoid_validity, 1);
  assert.equal(product.target_100_known_valid_ceiling, 0);
  assert.equal(product.target_100_input_upper_bound, 1);
  assert.equal(product.unambiguous_eligible_autoids, 0);
});
