import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { PROFILE_DOC } from '../../../packs/workflow/case-compile/functions/test-support.ts';
import { numberCopies, replacementId, run } from './number-mindmap-copy.ts';

const sha = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const title = 'private synthetic heading';
const candidate = (id: string | undefined, data = {}) => ({
  data: { id, text: title, priority: 2, ...data },
  children: [{ data: { text: 'private synthetic expected result' } }],
});
const doc = (...children: unknown[]) => JSON.stringify({ root: { data: { id: 'root', text: 'private synthetic group' }, children } });
function fixture(t: TestContext, pattern = '^[0-9]{12,24}$') {
  const base = mkdtempSync(join(tmpdir(), 'synthetic-number-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const put = (file: string, text: string) => {
    writeFileSync(join(base, file), text, { mode: 0o600, flag: 'wx' });
    return { file, sha256: sha(text) };
  };
  const profile = put('profile.json', JSON.stringify({ ...PROFILE_DOC, workbook: { ...PROFILE_DOC.workbook, autoid_pattern: pattern } }));
  const input = (text: string, document_id = '7770001', selectors: string | string[] = 'all') =>
    ({ ...put(document_id + '.json', text), document_id, selectors });
  const manifest = (documents: unknown[], extra = {}, name = 'manifest.json') => {
    put(name, JSON.stringify({ profile, rule: 'marked', documents, ...extra }));
    return join(base, name);
  };
  const out = join(base, 'new');
  const receipt = () => JSON.parse(readFileSync(join(out, 'receipt.json'), 'utf8'));
  return { base, put, profile, input, manifest, out, receipt };
}

test('only approved fields are inserted and every mapping is reversible and private', t => {
  const f = fixture(t);
  const text = doc(candidate('first'), candidate('second', { auto: '01' }), candidate('existing', { autoid: '112233445566' }),
    candidate('excluded', { auto: 'NO' }), candidate('bad-marker', { auto: 'unlisted' }), { ...candidate('no-steps'), children: [] });
  const source = f.input(text);
  const manifest = f.manifest([source]);
  const result = run(['--manifest', manifest, '--out', f.out]);
  assert.equal(result.code, 0);
  const report = JSON.parse(result.output), row = f.receipt().documents[0];
  assert.equal(report.receipt_sha256, sha(readFileSync(join(f.out, 'receipt.json'))));
  assert.equal(report.profile_sha256, f.profile.sha256);
  assert.equal(report.manifest_sha256, sha(readFileSync(manifest)));
  assert.deepEqual(row.counts, report.counts);
  assert.equal(row.counts.same_title, 6);
  assert.equal(row.counts.added, 2);
  assert.equal(row.counts.existing, 1);
  assert.equal(row.counts.excluded, 1);
  assert.equal(row.counts.ineligible, 2);
  assert.equal(row.counts.untouched, 4);
  assert.equal(row.source_sha256, sha(text));
  assert.equal(row.document_id, source.document_id);
  const bytes = readFileSync(join(f.out, row.copy_file));
  assert.equal(row.copy_sha256, sha(bytes));
  assert.equal(readFileSync(join(f.base, source.file), 'utf8'), text);
  assert.deepEqual(row.mappings.map((m: {selector:string}) => m.selector), ['n/first', 'n/second']);
  const copy = JSON.parse(bytes.toString());
  for (const [index, mapping] of row.mappings.entries()) {
    assert.match(mapping.autoid, /^[1-9][0-9]{19}$/);
    assert.equal(copy.root.children[index].data.autoid, mapping.autoid);
    delete copy.root.children[index].data.autoid;
    assert.equal(result.output.includes(mapping.autoid), false);
  }
  assert.deepEqual(copy, JSON.parse(text));
  assert.equal(statSync(f.out).mode & 0o777, 0o700);
  for (const file of readdirSync(f.out)) assert.equal(statSync(join(f.out, file)).mode & 0o777, 0o600);
  for (const hidden of [title, source.document_id, f.base, 'n/first']) assert.equal(result.output.includes(hidden), false);
  assert.equal(JSON.stringify(row).includes(title), false);
  assert.throws(() => numberCopies(manifest, f.out));
  assert.deepEqual(readFileSync(join(f.out, row.copy_file)), bytes);
});

test('the same selector stays stable across edits and order changes, including double encoding', t => {
  const f = fixture(t, '^\\d{20}$');
  const tagged = candidate('kept', { resource: ['synthetic'] });
  const raw = doc(candidate('other'), tagged, candidate('unselected', { resource: ['synthetic'] }));
  const source = f.input(JSON.stringify(raw), '7770002', ['n/kept', 'n/missing']);
  const manifest = f.manifest([source], { rule: 'tagged' });
  const { counts } = numberCopies(manifest, f.out);
  assert.deepEqual([counts.added, counts.outside_rule, counts.unselected, counts.unresolved_selectors], [1, 1, 1, 1]);
  const row = f.receipt().documents[0];
  const inner = JSON.parse(readFileSync(join(f.out, row.copy_file), 'utf8'));
  assert.equal(typeof inner, 'string');
  assert.equal(JSON.parse(inner).root.children[1].data.autoid, replacementId(source.document_id, 'n/kept'));
  const changed = JSON.stringify({ ...JSON.parse(doc(candidate('kept', { text: 'another title' }))), revision: 2 });
  const revision = f.put('revision.json', changed);
  const next = join(f.base, 'revision');
  numberCopies(f.manifest([{ ...source, ...revision, selectors: 'all' }], {}, 'second.json'), next);
  assert.deepEqual(JSON.parse(readFileSync(join(next, 'receipt.json'), 'utf8')).documents[0].mappings, row.mappings);
  assert.notEqual(replacementId('7770001', 'n/kept'), replacementId('7770002', 'n/kept'));
});

test('unstable and duplicate node identities, malformed numbers, author exclusions and repeated selectors stay untouched', t => {
  const f = fixture(t);
  const text = doc(candidate('a', { autoid: '112233445566' }), candidate('b', { autoid: '112233445566' }),
    candidate(undefined), candidate('same'), candidate('same'), candidate('unread', { autoid: '' }),
    candidate('null', { autoid: null }), candidate('bad', { autoid: 'x' }), candidate('explicit', { auto: false }));
  const another = f.input(doc(candidate('same-request')), '7770002', ['n/same-request', 'n/same-request']);
  const { counts } = numberCopies(f.manifest([f.input(text), another]), f.out);
  assert.deepEqual([counts.duplicate_autoid, counts.ambiguous_node, counts.unstable_node, counts.malformed, counts.excluded], [2, 3, 1, 3, 1]);
  assert.equal(counts.added, 0);
  assert.deepEqual(readdirSync(f.out), ['receipt.json']);
});

test('reserved, original and prior-copy collisions never choose a replacement by trial and error', t => {
  const f = fixture(t);
  const source = f.input(doc(candidate('a'), candidate('b'), candidate('c')));
  const allocated = (suffix: string) => replacementId(source.document_id, 'n/' + suffix);
  const other = f.input(doc(candidate('d', { autoid: allocated('a') })), '7770002');
  const { counts, receipt_sha256 } = numberCopies(f.manifest([source, other], { reserved_ids: [allocated('b')] }), f.out);
  assert.deepEqual([counts.added, counts.conflicts], [1, 2]);
  const previous = { file: join(f.out, 'receipt.json'), sha256: receipt_sha256 };
  const second = f.manifest([source], { reserved_ids: [allocated('b')], prior_receipts: [previous] }, 'second.json');
  const again = numberCopies(second, join(f.base, 'second'));
  assert.deepEqual([again.counts.added, again.counts.conflicts], [0, 3]);
});

test('incompatible profile patterns leave nodes untouched', t => {
  const f = fixture(t, '^[A-Z]+$');
  const { counts } = numberCopies(f.manifest([f.input(doc(candidate('a')))]), f.out);
  assert.equal(counts.incompatible_pattern, 1);
  assert.equal(counts.copies, 0);
});

test('precision of unrelated numeric metadata survives the round trip', t => {
  const f = fixture(t);
  const numbers = '[12345678901234567890123456,0.100000000000000001,-0,1.23e-12]';
  const text = doc(candidate('a')).replace('{"root"', '{"meta":' + numbers + ',"root"');
  numberCopies(f.manifest([f.input(text)]), f.out);
  assert.ok(readFileSync(join(f.out, f.receipt().documents[0].copy_file), 'utf8').includes(numbers));
});

test('duplicate keys, unsafe identifiers, changed sources and path aliases fail without exposing data', t => {
  const f = fixture(t);
  const source = doc(candidate('a'));
  const duplicate = source.replace('"id":"a"', '"id":"a","\\u0069d":"b"');
  const bad = [duplicate, JSON.stringify(duplicate), source.replace('"id":"a"', '"id":12345678901234567891'),
    source.replace('"id":"a"', '"id":"a","autoid":12345678901234567891'), source.replace(title, '\\u0000' + title)];
  function refuses(file: string) {
    assert.deepEqual(run(['--manifest', file, '--out', f.out]), { code: 1, output: '{"errors":1}' });
    assert.equal(existsSync(f.out), false);
  }
  bad.forEach((text, i) => refuses(f.manifest([f.input(text, String(i + 1))], {}, 'invalid-' + i)));
  const original = f.input(source);
  refuses(f.manifest([{ ...original, sha256: '1'.repeat(64) }], {}, 'mismatch'));
  refuses(f.manifest([original], { profile: { ...f.profile, sha256: '1'.repeat(64) } }, 'wrong-profile'));
  symlinkSync(join(f.base, original.file), join(f.base, 'alias'));
  refuses(f.manifest([{ ...original, file: 'alias' }], {}, 'link'));
  assert.equal(readFileSync(join(f.base, original.file), 'utf8'), source);
});
