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
async function download(dir: string, opts: { build?: string; subject?: string; credential?: boolean; contract?: unknown; profile?: unknown; inventory?: unknown } = {}) {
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
    run, pack: 'case-compile@3.0.0', product: 'synthetic-product', version: 'synthetic-line', build: opts.build ?? 'synthetic-build',
    root: ROOT, command_policy: policy, sources, groups: [{ kind: 'case-compile', bed: 'bed-a' }],
    target_basis: [{ field: 'product', value: 'synthetic-product' }, { field: 'version', value: 'synthetic-line' },
      { field: 'build', value: opts.build ?? 'synthetic-build', line: 'synthetic-line', root: ROOT, composition: COMPOSITION }].map(data => ({
        statement: { data }, qualifier: { epistemic: 'verified' }, validity: { status: 'valid' },
      })),
    items: [{ location: 'src:' + sha(source) + '/kityminder@1/n/a', fields: { autoid: ID } }],
  }));
  const cases = [indexed(source, 'a', ID, 'Declared module'), indexed(source, 'a', ID, 'Declared module'),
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
  assert.equal(two.credential_lines, 2);
  assert.equal(two.method_candidates, 0);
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
  const report = await compileCapabilities([managed, cells, closed]);
  assert.equal(report.invalid_directories, 0);
  const [one, two, three] = report.snapshots;
  assert.equal(one.context_matched, 1);
  assert.equal(one.method_candidates, 1);
  assert.equal(two.environment?.cell_methods_open, 1);
  assert.equal(three.environment?.cell_methods_open, 0);
  assert.equal(three.environment?.cell_methods_unopened_candidates, 1);
});

test('all 156 original cases remain visible when one case was selected and an identifier repeats', async t => {
  const dir = await scratch(t);
  const subject = map('synthetic', Array.from({ length: 156 }, (_, i) =>
    node(i === 0 ? 'a' : 'node' + i, i === 0 ? ID : i < 3 ? NEXT : String(990000000000001000n + BigInt(i)), line)));
  await download(dir, { subject });
  const [row] = (await compileCapabilities([dir])).snapshots;
  assert.equal(row.cases, 156);
  assert.equal(row.selected, 1);
  assert.equal(row.unique_cases, 155);
  assert.equal(row.duplicate_autoid, 2);
  assert.equal(row.exact_command_lines, 156);
  assert.equal(row.author_paths[0].cases, 156);
  assert.equal(row.missing_module + row.mismatched_index + row.modules.reduce((n, m) => n + m.cases, 0), 156);
});
