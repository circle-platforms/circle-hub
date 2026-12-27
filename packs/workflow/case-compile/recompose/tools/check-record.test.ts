import '../../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertEnglish } from '../../testing/english.ts';
import { frozenRunFixture, writeFrozenRun, type FrozenRunFixture } from '../../testing/recompose-frozen.ts';
import { main } from './check-record.ts';
import { itemSubmission, submissionFor } from './submit-records.ts';

const PACK_DIR = fileURLToPath(new URL('../', import.meta.url));

type Row = { [key: string]: any };
const lite = (row: Row, method: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  item: row.id,
  method: { kind: 'declared', text: '合成方法', sources: [row.fields.atoms[0].reference], basis: '合成依据', ...method },
  ...extra,
});

async function runCli(argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const stdout = process.stdout.write.bind(process.stdout);
  const stderr = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    out.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    err.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    const code = await main(argv);
    return { code, out: out.join(''), err: err.join('') };
  } finally {
    process.stdout.write = stdout;
    process.stderr.write = stderr;
  }
}

async function withFrozenRun<T>(run: (dir: { root: string; runDir: string; recDir: string; frozen: FrozenRunFixture }) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), 'rc-check-frozen-'));
  try {
    const runDir = join(root, 'run');
    const recDir = join(root, 'records');
    await mkdir(recDir);
    const frozen = await writeFrozenRun(runDir);
    return await run({ root, runDir, recDir, frozen });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('check-record supports --help and accepts valid single lite record and directory against the frozen run', async () => {
  const help = await runCli(['--help']);
  assert.equal(help.code, 0);
  assert.match(help.out, /--file/);

  await withFrozenRun(async ({ runDir, recDir, frozen }) => {
    await writeFile(join(recDir, '01.json'), JSON.stringify(lite(frozen.items[0])), 'utf8');
    await writeFile(join(recDir, '02.json'), JSON.stringify(lite(frozen.items[1])), 'utf8');

    const single = await runCli(['--file', join(recDir, '01.json'), '--run', runDir]);
    assert.equal(single.code, 0, single.err + single.out);
    assert.equal(single.err, '');
    assert.equal(JSON.parse(single.out).ok, true);

    const dirRes = await runCli(['--file', recDir, '--run', runDir]);
    assert.equal(dirRes.code, 0, dirRes.err + dirRes.out);
    const parsed = JSON.parse(dirRes.out);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.checked, 2);
    assert.equal(parsed.passed, 2);
    assert.equal(parsed.hub_checks.ran, true);
    assert.deepEqual(parsed.hub_checks.checks, ['record', 'full_set']);
  });
});

test('a cited bound specification is sent as grounds and checked from its verified downloaded text', async () => {
  await withFrozenRun(async ({ root, runDir, recDir, frozen }) => {
    const text = Buffer.from('# Synthetic specification\nThe test feature requires the declared procedure.\n');
    const otherText = Buffer.from('# Another bound specification\nAn independent source.\n');
    const sourceRef = (bytes: Buffer) => 'src:' + createHash('sha256').update(bytes).digest('hex');
    const first = sourceRef(text), second = sourceRef(otherText);
    const binary = sourceRef(Buffer.from([0, 255, 1]));
    const unbound = sourceRef(Buffer.from('Unbound source'));
    const media = 'text/markdown; charset=utf-8';
    const binding = (reference: string, mediaType = media) => ({ slot: 'evidence', role: 'expected', reference, media_type: mediaType });
    const evidence = [binding(first), binding(second), binding(binary, 'image/png')];
    const run = { ...frozen.run, sources: [...frozen.run.sources, ...evidence] };
    const paths = ['sources/spec.md', 'sources/spec.2.md', 'sources/image.png'];
    const index = evidence.map((row, i) => ({ ...row, file: paths[i], sha256: row.reference.slice(4) }));
    await writeFile(join(runDir, 'run.json'), JSON.stringify(run));
    await mkdir(join(runDir, 'sources'));
    await writeFile(join(runDir, paths[0]!), text);
    await writeFile(join(runDir, paths[1]!), otherText);
    await writeFile(join(runDir, paths[2]!), Buffer.from([0, 255, 1]));
    await writeFile(join(runDir, 'sources.json'), JSON.stringify(index));
    const item = frozen.items[0]!, own = item.fields.atoms[0].reference, otherAtom = frozen.items[1]!.fields.atoms[0].reference;
    const expectation = item.fields.atoms.find((atom: Row) => atom.kind === 'expectation')!;
    const file = lite(item, { sources: [own, first, second] }, {
      slots: [{ atom_id: expectation.id, knowledge_location: 'recomposable_from_elsewhere', evidence_refs: [first] }],
      preconditions: [{ atom_id: item.fields.atoms[0].id, status: 'declared', source_refs: [second], summary: 'Synthetic prerequisite' }],
    });
    const secondary = lite(item, {}, {preconditions:[
      {atom_id:'a1', summary:'first', adjudication_state:'missing_prerequisite',source_refs:[first]},
      {atom_id:'a1', summary:'second', adjudication_state:'settled',source_refs:[second]},
    ]});
    assert.deepEqual(itemSubmission(item, secondary, 'scripted', run).slots.record[0].grounds, [first,second]);
    const claim = itemSubmission(item, file, 'scripted', run).slots.record[0];
    assert.deepEqual(claim.grounds, [first, second]);
    assert.deepEqual(claim.data.expected_results.method.sources, file.method.sources);
    assert.deepEqual(itemSubmission(item, { ...file, method: { ...file.method, sources: [own] } }, 'scripted', run).slots.record[0].grounds, [first, second], 'slots and prerequisites cite sources independently');
    assert.equal(itemSubmission(item, lite(item, { text: first }), 'scripted', run).slots.record[0].grounds, undefined, 'a reference mentioned only in prose is not a citation');
    assert.equal(itemSubmission(item, file, 'scripted').slots.record[0].grounds, undefined, 'without a frozen run the citation itself grants nothing');
    const submission = submissionFor(run, [file], 'scripted', true);
    assert.deepEqual(submission.items[0].slots.record[0], claim);
    assert.deepEqual(submission.items[1].slots.record, [], 'the other case receives no grounds');
    const recordFile = join(recDir, '01.json');
    const checked = async (record: unknown) => {
      await writeFile(recordFile, JSON.stringify(record));
      return await runCli(['--file', recordFile, '--run', runDir]);
    };
    const passed = await checked(file);
    assert.equal(passed.code, 0, passed.out);
    const unknown = async (record: unknown, pointer: string) => {
      const result = await checked(record);
      assert.notEqual(result.code, 0);
      const report = JSON.parse(result.out);
      assert.ok(report.problems.some((p: Row) => p.code === 'missing_input' && p.verdict === 'inconc' && p.pointer === pointer), JSON.stringify(report.problems));
      return report.problems;
    };

    // A different case’s atom, an unbound document, a selector guessed from a bound source,
    // a non-textual source, and a URL cannot be added to the submission as grounds.
    for (const reference of [otherAtom, unbound, first + '/text@1/line/1', binary, 'https://192.0.2.5/spec.md']) {
      const invalid = lite(item, { sources: [own, reference] });
      assert.equal(itemSubmission(item, invalid, 'scripted', run).slots.record[0].grounds, undefined);
      await unknown(invalid, '/record/expected_results/method/sources/1');
    }

    // A valid declaration in run.json is no substitute for the actual downloaded bytes.
    await writeFile(join(runDir, paths[0]!), 'Modified bytes');
    const corrupted = await unknown(file, '/record/expected_results/method/sources/1');
    assert.equal(corrupted.some((p: Row) => p.pointer === '/record/expected_results/method/sources/2'), false, 'an independent verified source remains readable');
    await writeFile(join(runDir, paths[0]!), text);

    await writeFile(join(runDir, 'sources.json'), JSON.stringify([{ ...index[0], file: null, withheld: 'synthetic withheld' }, index[1], index[2]]));
    await unknown(file, '/record/expected_results/method/sources/1');
    await writeFile(join(runDir, 'sources.json'), JSON.stringify(index));

    // Even a matching digest of an external symlink is not a downloaded source file.
    const external = join(root, 'external.md');
    await writeFile(external, text);
    await rm(join(runDir, paths[0]!));
    await symlink(external, join(runDir, paths[0]!));
    await unknown(file, '/record/expected_results/method/sources/1');
    await rm(join(runDir, paths[0]!));
    await writeFile(join(runDir, paths[0]!), text);

    // The exact source manifest binding must agree with the frozen run's slot, role and media type.
    for (const changed of [{ slot: 'subject' }, { role: 'subject' }, { media_type: 'application/octet-stream' }]) {
      await writeFile(join(runDir, 'sources.json'), JSON.stringify([{ ...index[0], ...changed }, index[1], index[2]]));
      await unknown(file, '/record/expected_results/method/sources/1');
    }
    await writeFile(join(runDir, 'sources.json'), JSON.stringify(index));

    for (const altered of [{ slot: 'subject' }, { role: 'subject' }, { media_type: 'application/octet-stream' }]) {
      const wrongRun = { ...run, sources: [...frozen.run.sources, { ...evidence[0], ...altered }, ...evidence.slice(1)] };
      assert.deepEqual(itemSubmission(item, file, 'scripted', wrongRun).slots.record[0].grounds, [second]);
      await writeFile(join(runDir, 'run.json'), JSON.stringify(wrongRun));
      await unknown(file, '/record/expected_results/method/sources/1');
    }
    const invalidText = Buffer.from([0xff, 0xfe, 0x7b]);
    const invalidRef = sourceRef(invalidText);
    const invalidBinding = binding(invalidRef);
    const invalidRun = { ...run, sources: [...run.sources, invalidBinding] };
    await writeFile(join(runDir, 'run.json'), JSON.stringify(invalidRun));
    await writeFile(join(runDir, 'sources/invalid.md'), invalidText);
    await writeFile(join(runDir, 'sources.json'), JSON.stringify([...index, { ...invalidBinding, file: 'sources/invalid.md', sha256: invalidRef.slice(4) }]));
    const invalid = lite(item, { sources: [own, invalidRef] });
    assert.deepEqual(itemSubmission(item, invalid, 'scripted', invalidRun).slots.record[0].grounds, [invalidRef], 'the Hub still checks the source declared as text');
    await unknown(invalid, '/record/expected_results/method/sources/1');

    await writeFile(join(runDir, 'sources.json'), JSON.stringify(index));
    await writeFile(join(runDir, 'run.json'), JSON.stringify(run));
    const restored = await checked(file);
    assert.equal(restored.code, 0, restored.out);
    await writeFile(join(recDir, '02.json'), JSON.stringify(lite(frozen.items[1]!)));
    const batch = await runCli(['--file', recDir, '--run', runDir]);
    assert.equal(batch.code, 0, batch.out);
    assert.deepEqual(JSON.parse(batch.out).hub_checks.checks, ['record', 'full_set']);
  });
});

test('check-record rejects bad UTF-8, broken JSON, full schema misuse, missing item/method, duplicate item, incomplete run, and symlinks', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'rc-check-bad-'));
  try {
    const badUtf8 = join(root, 'bad-utf8.json');
    await writeFile(badUtf8, Buffer.from([0x7b, 0xff, 0xfe, 0x7d]));
    const rUtf8 = await runCli(['--file', badUtf8]);
    assert.equal(rUtf8.code, 1);
    assert.match(rUtf8.err, /^Invalid parameters: /);
    assert.match(rUtf8.out, /UTF-8/);

    const badJson = join(root, 'broken.json');
    await writeFile(badJson, '{"item": "n/1",', 'utf8');
    const rJson = await runCli(['--file', badJson]);
    assert.equal(rJson.code, 1);
    assert.match(rJson.err, /^Invalid parameters: /);
    assert.match(rJson.out, /JSON/);

    const fullSchema = join(root, 'full.json');
    await writeFile(
      fullSchema,
      JSON.stringify({
        item: 'n/case1',
        schema: 'recompose-record@2',
        handling: 'handled',
        method: { kind: 'declared' },
      }),
      'utf8',
    );
    const rFull = await runCli(['--file', fullSchema]);
    assert.equal(rFull.code, 1);
    assert.match(rFull.out, /the tool builds the full recompose-record@2 from it/);

    const noItem = join(root, 'no-item.json');
    await writeFile(noItem, JSON.stringify({ method: { kind: 'declared' } }), 'utf8');
    assert.equal((await runCli(['--file', noItem])).code, 1);

    const noMethod = join(root, 'no-method.json');
    await writeFile(noMethod, JSON.stringify({ item: 'n/case1' }), 'utf8');
    const rNoMethod = await runCli(['--file', noMethod]);
    assert.equal(rNoMethod.code, 1);
    assert.match(rNoMethod.out, /method/);

    const badKind = join(root, 'bad-kind.json');
    await writeFile(badKind, JSON.stringify({ item: 'n/case1', method: { kind: 'guess' } }), 'utf8');
    assert.equal((await runCli(['--file', badKind])).code, 1);

    const dupDir = join(root, 'dup');
    await mkdir(dupDir);
    const same = { item: 'n/same', method: { kind: 'declared', text: '合成方法', sources: ['ref'], basis: '合成依据' } };
    await writeFile(join(dupDir, 'a.json'), JSON.stringify(same), 'utf8');
    await writeFile(join(dupDir, 'b.json'), JSON.stringify(same), 'utf8');
    const rDup = await runCli(['--file', dupDir]);
    assert.equal(rDup.code, 1);
    assert.match(rDup.err, /^Occupied: /);
    assert.match(rDup.err, /n\/same/);

    const runDir = join(root, 'run');
    const frozen = await writeFrozenRun(runDir);
    const oneDir = join(root, 'one');
    await mkdir(oneDir);
    await writeFile(join(oneDir, '01.json'), JSON.stringify(lite(frozen.items[0])), 'utf8');
    const rMissingCase = await runCli(['--file', oneDir, '--run', runDir]);
    assert.equal(rMissingCase.code, 1);
    assert.match(rMissingCase.out, /Missing recomposed records for 1 test case\(s\)/);

    const rMissing = await runCli(['--file', join(root, 'does-not-exist.json')]);
    assert.equal(rMissing.code, 1);
    assert.match(rMissing.err, /^Not found: /);
    // The model that writes a record runs this check itself and reads its failure line.
    for (const refused of [rUtf8, rJson, rFull, rNoMethod, rDup, rMissing, await runCli(['--records', oneDir])]) assertEnglish(refused.err);
    for (const refused of [rUtf8, rJson]) for (const problem of JSON.parse(refused.out).problems) assertEnglish(problem.message);

    const linkPath = join(root, 'link.json');
    try {
      await symlink(noItem, linkPath);
    } catch (error) {
      if (process.platform === 'win32' && (error as NodeJS.ErrnoException).code === 'EPERM') {
        t.skip('creating a file symlink needs Windows Developer Mode or elevation');
        return;
      }
      throw error;
    }
    const rLink = await runCli(['--file', linkPath]);
    assert.equal(rLink.code, 1);
    assert.match(rLink.err, /^Invalid parameters: .*symlink/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a method source written as the original sentence is refused locally, once for each value, with the Hub check\'s own words', async () => {
  await withFrozenRun(async ({ runDir, recDir, frozen }) => {
    const [first, second] = frozen.items;
    const words = first.fields.atoms.map((atom: { text: string }) => atom.text);
    await writeFile(join(recDir, '01.json'), JSON.stringify(lite(first, { sources: words })), 'utf8');
    await writeFile(join(recDir, '02.json'), JSON.stringify(lite(second)), 'utf8');

    const result = await runCli(['--file', recDir, '--run', runDir]);
    assert.equal(result.code, 1, result.out);
    const report = JSON.parse(result.out);
    assert.equal(report.ok, false);
    assert.equal(report.failed, 1);
    assert.deepEqual(report.items.map((entry: { ok: boolean }) => entry.ok), [false, true]);
    assert.equal(report.problems.length, words.length, JSON.stringify(report.problems));
    for (const [index, value] of words.entries()) {
      const problem = report.problems[index];
      assert.equal(problem.file, '01.json');
      assert.equal(problem.item, first.id);
      assert.equal(problem.check, 'record');
      assert.equal(problem.verdict, 'inconc');
      assert.equal(problem.code, 'missing_input');
      assert.ok(problem.message.includes(value), problem.message);
    }
    assert.match(result.err, /^Invalid parameters: /);
  });
});

test('a record that cites the original sentences by their references, and the locked tree by tree references, passes the same check', async () => {
  await withFrozenRun(async ({ runDir, recDir, frozen }) => {
    const [first, second] = frozen.items;
    await writeFile(join(recDir, '01.json'), JSON.stringify(lite(first, { sources: first.fields.atoms.map((atom: { reference: string }) => atom.reference) })), 'utf8');
    const tree = `tree:${frozen.root}/commands/widget/health/interval@${'1'.repeat(64)}`;
    await writeFile(join(recDir, '02.json'), JSON.stringify(lite(second, { sources: [tree] })), 'utf8');
    const result = await runCli(['--file', recDir, '--run', runDir]);
    assert.equal(result.code, 0, result.out);
    assert.equal(JSON.parse(result.out).ok, true);
  });
});

test('a field outside the closed set the pack declares is refused before the Hub refuses the whole record, at its place and with what is allowed', async () => {
  await withFrozenRun(async ({ runDir, recDir, frozen }) => {
    const [first, second] = frozen.items;
    await writeFile(join(recDir, '01.json'), JSON.stringify(lite(first, {}, { slots: [{ atom_id: 'a2', knowledge_location: 'has_knowledge', evidence_refs: [], proposal: null }] })), 'utf8');
    await writeFile(join(recDir, '02.json'), JSON.stringify(lite(second, { sources: ['不是引用的原句文字'] })), 'utf8');
    const result = await runCli(['--file', recDir, '--run', runDir]);
    assert.equal(result.code, 1, result.out);
    const report = JSON.parse(result.out);
    const refused = report.problems.filter((problem: Row) => problem.check === 'slots');
    assert.equal(refused.length, 1, JSON.stringify(report.problems));
    assert.equal(refused[0].code, 'SUBMISSION_SCHEMA_VIOLATION');
    assert.equal(refused[0].item, first.id);
    assert.equal(refused[0].pointer, '/slots/record/0/data/expected_results/slots/0/knowledge_location');
    assert.equal(refused[0].at, 'slots[0].knowledge_location', 'the place is the one in the file of the recomposer');
    assert.equal(refused[0].message, 'slots[0].knowledge_location: got "has_knowledge"; expected "has_verification_knowledge" | "recomposable_from_elsewhere" | "genuinely_missing"');
    assert.ok(report.problems.some((problem: Row) => problem.check === 'record' && problem.item === second.id));
    // The recomposer reads the report, so what the check says to the people of the Hub beside each statement is not in it.
    for (const problem of report.problems) { assertEnglish(problem.message, problem.check); assert.deepEqual(['english', 'missing_fact', 'next_action', 'owner', 'due', 'expected_types'].filter((key) => key in (problem.data ?? {})), []); }
    assertEnglish(result.err);
    const unread = report.problems.find((problem: Row) => problem.check === 'record');
    assert.match(unread.message, /^"不是引用的原句文字" in method\.sources\[0\] is no reference that can be read here\. Allowed: /);
    assert.deepEqual(unread.data.places, ['/record/expected_results/method/sources/0']);
    assert.deepEqual(report.hub_checks.not_run.map((row: Row) => row.check), ['quotes', 'full_set']);
  });
});

test('a record whose commands pass a limit of the command tree is told which one, and is not told that the tree lacks them', async () => {
  await withFrozenRun(async ({ runDir, recDir, frozen }) => {
    const [first] = frozen.items as Row[], action = first.fields.atoms.find((atom: Row) => atom.kind === 'action');
    for (const [name, commands, limit] of [
      ['one command too long', [Array.from({ length: 140 }, () => 'widget').join(' ')], /^one command has more than 128 tokens; /],
      ['too many commands', Array.from({ length: 130 }, (_, n) => `widget name p${n}`), /^these commands are more than one selection from the command tree takes: at most 128 complete commands of at most 8192 bytes each; /],
    ] as const) {
      const file = join(recDir, `${commands.length}.json`);
      await writeFile(file, JSON.stringify(lite(first, {}, { adapted: [{ atom: action.id, action: 'equivalent_form', equivalence_reason: '合成', commands, source_of_value: action.reference }] })), 'utf8');
      const result = await runCli(['--file', file, '--run', runDir]), problems = JSON.parse(result.out).problems as Row[];
      assert.equal(result.code, 1, name);
      for (const problem of problems) assertEnglish(problem.message, name);
      assert.ok(problems.some((problem) => limit.test(problem.message)), `${name}: ${problems[0]!.message}`);
      const unsettled = problems.filter((problem) => /is not settled/.test(problem.message));
      assert.equal(unsettled.length, commands.length);
      assert.ok(unsettled.every((problem) => /: the locked command tree was not read completely for the commands of this record\. /.test(problem.message)), unsettled[0]!.message);
    }
  });
});

test('without --run the report says the Hub checks did not run, so a green shape check is not read as the Hub\'s acceptance', async () => {
  await withFrozenRun(async ({ recDir, frozen }) => {
    const first = frozen.items[0];
    await writeFile(join(recDir, '01.json'), JSON.stringify(lite(first, { sources: ['不是引用的原句文字'] })), 'utf8');
    const result = await runCli(['--file', join(recDir, '01.json')]);
    assert.equal(result.code, 0, result.out);
    const report = JSON.parse(result.out);
    assert.equal(report.ok, true);
    assert.equal(report.hub_checks.ran, false);
    assert.match(report.hub_checks.why, /--run/);
    assert.deepEqual(report.hub_checks.checks, []);
  });
});

test('every check of checks.json is run locally or reported as not run, so a new Hub check cannot go unnoticed', async () => {
  await withFrozenRun(async ({ runDir, recDir, frozen }) => {
    await writeFile(join(recDir, '01.json'), JSON.stringify(lite(frozen.items[0])), 'utf8');
    await writeFile(join(recDir, '02.json'), JSON.stringify(lite(frozen.items[1])), 'utf8');
    const report = JSON.parse((await runCli(['--file', recDir, '--run', runDir])).out);
    const declared: string[] = JSON.parse(await readFile(join(PACK_DIR, 'checks.json'), 'utf8')).checks.map((check: { id: string }) => check.id);
    const accounted: string[] = [...report.hub_checks.checks, ...report.hub_checks.not_run.map((row: { check: string }) => row.check)];
    assert.deepEqual([...accounted].sort(), [...declared].sort());
    for (const row of report.hub_checks.not_run) assert.ok(typeof row.why === 'string' && row.why.length > 0, JSON.stringify(row));
  });
});

test('the download must carry the locked command tree of the same run, or the check refuses instead of guessing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rc-check-tree-'));
  try {
    const frozen = frozenRunFixture();
    const recDir = join(root, 'records');
    await mkdir(recDir);
    await writeFile(join(recDir, '01.json'), JSON.stringify(lite(frozen.items[0])), 'utf8');
    await writeFile(join(recDir, '02.json'), JSON.stringify(lite(frozen.items[1])), 'utf8');

    const noTree = join(root, 'no-tree');
    await mkdir(noTree);
    await writeFile(join(noTree, 'run.json'), JSON.stringify(frozen.run));
    const missing = await runCli(['--file', recDir, '--run', noTree]);
    assert.equal(missing.code, 1);
    assert.match(missing.err, /^Not found: /);
    assert.match(missing.err, /knowledge\/nodes\.jsonl/);
    assert.match(missing.err, /download-run\.ts/);

    const other = join(root, 'other-run');
    await writeFrozenRun(other, { ...frozen, nodes: frozen.nodes.replace(frozen.run.run, 'run_01bbbbbbbbbbbbbbbbbbbbbbbb') });
    const wrong = await runCli(['--file', recDir, '--run', other]);
    assert.equal(wrong.code, 1);
    assert.match(wrong.err, /^Invalid parameters: /);
    assert.match(wrong.err, /knowledge\/nodes\.jsonl/);
    assert.ok(wrong.err.includes(frozen.run.run), wrong.err);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('--run is the run directory: its run.json file, a missing directory, a link and a directory without a run.json that can be read are refused, each naming the one-line correct form the other tools give', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rc-check-run-form-'));
  try {
    const frozen = frozenRunFixture();
    const recDir = join(root, 'records');
    await mkdir(recDir);
    await writeFile(join(recDir, '01.json'), JSON.stringify(lite(frozen.items[0])), 'utf8');
    const runDir = join(root, 'recompose-run');
    await writeFrozenRun(runDir, frozen);
    await symlink(runDir, join(root, 'link-run'), process.platform === 'win32' ? 'junction' : undefined);
    for (const [name, bytes] of [['no-run', null], ['no-json', '{"items": ['], ['no-text', Buffer.from([0x7b, 0xff])]] as const) { await mkdir(join(root, name)); if (bytes !== null) await writeFile(join(root, name, 'run.json'), bytes); }
    const form = "Expected: --run '<run dir>' (directory containing run.json, not run.json itself).";
    for (const [value, fact] of [[join(runDir, 'run.json'), /^Invalid parameters: --run path .*run\.json is not a regular directory/], [join(root, 'nothing'), /^Not found: --run directory not found: /], [join(root, 'link-run'), /^Invalid parameters: --run path .*link-run is not a regular directory/],
      [join(root, 'no-run'), /^Not found: .*run\.json.*Re-download/], [join(root, 'no-json'), /^Invalid parameters: run\.json .*JSON.*Re-download/], [join(root, 'no-text'), /^Invalid parameters: run\.json .*UTF-8.*Re-download/]] as const) {
      const refused = await runCli(['--file', recDir, '--run', value]);
      assert.equal(refused.code, 1, value);
      assert.equal(refused.out, '', value);
      assert.match(refused.err, fact, value);
      assert.ok(refused.err.trimEnd().endsWith(form), refused.err);
      assert.equal(refused.err.trim().split('\n').length, 1, refused.err);
      assertEnglish(refused.err, value);
    }
    const accepted = await runCli(['--file', recDir, '--run', runDir]);
    assert.ok(accepted.out.includes('"hub_checks"'), accepted.err);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a refusal of the self-check names the row and the field of the file, what stands there and what is taken', async () => {
  await withFrozenRun(async ({ runDir, recDir, frozen }) => {
    const [first] = frozen.items, own = first.fields.atoms[0].reference, file = join(recDir, '01.json');
    const [act] = first.fields.atoms.filter((atom: Row) => atom.kind === 'action');
    const refusals = async (extra: Record<string, unknown>, method: Record<string, unknown> = {}): Promise<Row[]> => {
      await writeFile(file, JSON.stringify({ ...lite(first, method), ...extra }));
      const result = await runCli(['--file', file, '--run', runDir]), report = JSON.parse(result.out);
      assert.deepEqual([result.code, report.ok], [1, false], result.out);
      for (const problem of report.problems) { assertEnglish(problem.message); assert.ok(result.err.includes(problem.message), result.err); }
      return report.problems;
    };
    const one = async (extra: Record<string, unknown>, method?: Record<string, unknown>): Promise<Row> => { const problems = await refusals(extra, method); assert.equal(problems.length, 1, JSON.stringify(problems)); return problems[0]!; };

    // the number of the test case in the place of the id of its item: the check knows which item is meant
    const byNumber = await one({ item: first.fields.case_id });
    assert.deepEqual([byNumber.at, byNumber.pointer], ['item', '/item']);
    assert.ok(byNumber.message.includes(JSON.stringify(first.fields.case_id)) && byNumber.message.endsWith(`for this test case ${JSON.stringify(first.id)}`), byNumber.message);
    const unknown = await one({ item: 'n/other' });
    assert.ok(unknown.message.endsWith(`such as ${JSON.stringify(first.id)}`), unknown.message);

    // the second of two rows, and a field of it that is not written
    const issue = await one({ open_issues: [{ missing: '合成缺口' }, { atom_id: 'a1', next_action: '编写时确定' }] });
    assert.deepEqual([issue.at, issue.pointer], ['open_issues[1].missing', '/record/open_issues/1/missing']);
    assert.ok(issue.message.startsWith('open_issues[1].missing is absent; it takes a text'), issue.message);

    // what the builder of the record refuses comes with what it takes, which the file of the check used to drop
    const slot = await one({ slots: [{ atom_id: act.id, knowledge_location: 'has_verification_knowledge' }] });
    assert.deepEqual([slot.at, slot.pointer], ['slots[0].atom_id', '/slots/0/atom_id']);
    assert.match(slot.message, /slots\[0\]\.atom_id is "a\d+", which is no expectation of this test case\. Allowed: a\d+/);
    // Of the method each field is named by itself, and an empty reference once, not a second time in a list that the tool makes.
    for (const [method, at, said] of [[{ basis: '' }, 'method.basis', 'method.basis is ""; it takes a text'], [{ text: null }, 'method.text', 'method.text is null; it takes a text'], [{ sources: [] }, 'method.sources', 'method.sources is []; it takes at least one reference'],
      [{ sources: [own, ''] }, 'method.sources[1]', 'method.sources[1]: got ""; expected at least 1 character(s)']] as const) { const found = await one({}, method); assert.deepEqual([found.at, found.message], [at, said]); }
    const unsaid = await one({}, { kind: 'missing', text: null, sources: [], basis: null });
    assert.deepEqual([unsaid.at, unsaid.message], ['method.kind', 'method.kind is "missing", and open_issues has no row that says what is missing']);

    // rows of one atom stand together in the record: the place is the one in the file
    const state = await one({ preconditions: [{ atom_id: act.id, summary: '甲', adjudication_state: 'settled' }, { atom_id: act.id, summary: '乙', adjudication_state: 'open' }] });
    assert.equal(state.at, 'preconditions[1].adjudication_state');
    const adapted = (commands: string[]) => ({ atom_id: act.id, action: 'equivalent_form', commands, equivalence_reason: '合成理由' });
    const command = await one({ adapted: [adapted(['widget health interval pool1 5']), adapted(['widget pool add pool1', 'widget health interval pool1 x'])] });
    assert.equal(command.at, 'adapted[1].commands[1]', JSON.stringify(command));
    assert.ok(command.message.startsWith('adapted[1].commands[1]: ') && command.message.includes('"x"'), command.message);
    // no placeholder is offered for a value that is missing: none is taken
    assert.ok(command.message.endsWith('Write a complete command of the locked command tree'), command.message);
    const unconditioned = await one({ adapted: [adapted(['widget health interval pool1 5']), { ...adapted(['widget pool add pool1']), action: 'parameter_change', load_bearing: true }] });
    assert.deepEqual([unconditioned.at, unconditioned.message], ['adapted[1].conditions', 'adapted[1].conditions: load_bearing is true and conditions is empty; it takes a text for each condition under which the change is equivalent']);
    const dropped = await one({ adapted: [adapted(['widget pool add pool1'])] });
    assert.ok(dropped.at === 'adapted[0]' && dropped.message.includes(`the command /commands/widget/health/interval of the author in ${act.id} is left out`), JSON.stringify(dropped));
    const source = await one({}, { sources: [own, '合成文字'] });
    assert.equal(source.at, 'method.sources[1]');
    const scope = await one({ execution_context: { segment: null, depth: 0, quote: first.fields.path[0] } });
    assert.equal(scope.at, 'execution_context.identity');
    assert.ok(scope.message.includes('{"from_plan":true}'), scope.message);
  });
});

test('the mark that the specification excludes a function is compared with the place it cites: the mind map is no specification, and words that do not stand there are refused', async () => {
  await withFrozenRun(async ({ runDir, recDir, frozen }) => {
    const text = '# 合成规格书\n\n1. 这个组件不支持\n   健康检查间隔。\n', reference = 'src:' + createHash('sha256').update(text).digest('hex');
    const [first] = frozen.items, file = join(recDir, '01.json'), media = 'text/markdown; charset=utf-8';
    const bound = { slot: 'evidence', role: 'expected', reference, media_type: media };
    const withSpecification = { ...frozen.run, sources: [...frozen.run.sources, bound], groups: frozen.run.groups.map((group: Row) => ({ ...group, inputs: [{ slot: 'evidence', parser: 'markdown@1', media_type: media, sha256: reference.slice(4) }] })) };
    await mkdir(join(runDir, 'sources'));
    await writeFile(join(runDir, 'sources/evidence'), text);
    await writeFile(join(runDir, 'sources.json'), JSON.stringify([{ ...bound, file: 'sources/evidence', sha256: reference.slice(4) }]));
    const check = async (run: Row, issue: Record<string, unknown>): Promise<Row> => {
      await writeFile(join(runDir, 'run.json'), JSON.stringify(run));
      await writeFile(file, JSON.stringify(lite(first, {}, { open_issues: [{ missing: '规格书写明不支持', specification_unsupported: true, ...issue }] })));
      return JSON.parse((await runCli(['--file', file, '--run', runDir])).out);
    };
    // a sentence that the document breaks over two lines is the same sentence
    const cited = await check(withSpecification, { source_ref: reference, quote: '不支持 健康检查间隔。' });
    assert.deepEqual([cited.ok, cited.notes], [true, undefined], JSON.stringify(cited.problems));

    const title = await check(withSpecification, { source_ref: first.fields.source_ref, quote: first.fields.path[0] });
    assert.equal(title.problems.length, 1, JSON.stringify(title.problems));
    assert.equal(title.problems[0].at, 'open_issues[0].source_ref');
    for (const part of [JSON.stringify(first.fields.source_ref), `allowed: ${reference}`, 'The mind map, its title included, is the text of the author and no specification']) assert.ok(title.problems[0].message.includes(part), title.problems[0].message);
    const invented = await check(withSpecification, { source_ref: reference, quote: '这个组件不支持任何间隔' });
    assert.deepEqual(invented.problems.map((problem: Row) => [problem.at, problem.code]), [['open_issues[0].quote', 'recompose.quote_not_verbatim']]);
    const half = await check(withSpecification, { source_ref: reference });
    assert.deepEqual(half.problems.map((problem: Row) => problem.at), ['open_issues[0].quote']);
    const none = await check(frozen.run, { source_ref: reference, quote: '这个组件不支持' });
    assert.ok(none.problems[0].message.includes('it has none: leave out source_ref, quote and specification_unsupported'), none.problems[0].message);

    // A record accepted before names no place. It stays accepted, and its recomposer is told that the mark does not count.
    const bare = await check(withSpecification, {});
    assert.equal(bare.ok, true);
    assert.deepEqual(bare.notes.map((note: Row) => [note.file, note.at]), [['01.json', 'open_issues[0]']]);
    assert.match(bare.notes[0].message, /The mark counts only with the reference of the specification/);
  });
});

test('a condition quotes a source word for word: the specification, an entry of the tree or the author, and a quote that stands in none of them is refused with its place', async () => {
  await withFrozenRun(async ({ runDir, recDir, frozen }) => {
    const text = '# 合成规格书\n\n**列一**：剩余的\n   数量\\_总和。\n', reference = 'src:' + createHash('sha256').update(text).digest('hex'), media = 'text/markdown; charset=utf-8';
    const [first] = frozen.items, file = join(recDir, '01.json'), result = first.fields.atoms.find((atom: Row) => atom.kind === 'expectation')!, bound = { slot: 'evidence', role: 'expected', reference, media_type: media };
    await mkdir(join(runDir, 'sources'));
    await writeFile(join(runDir, 'sources/evidence'), text);
    await writeFile(join(runDir, 'sources.json'), JSON.stringify([{ ...bound, file: 'sources/evidence', sha256: reference.slice(4) }]));
    await writeFile(join(runDir, 'run.json'), JSON.stringify({ ...frozen.run, sources: [...frozen.run.sources, bound], groups: frozen.run.groups.map((group: Row) => ({ ...group, inputs: [{ slot: 'evidence', parser: 'markdown@1', media_type: media, sha256: reference.slice(4) }] })) }));
    const entry = (await readFile(join(runDir, 'knowledge/nodes.jsonl'), 'utf8')).split('\n').slice(1).filter(Boolean).flatMap((line) => JSON.parse(line).entries as Row[])[0]!;
    const check = async (row: Record<string, unknown>, before: Record<string, unknown>[] = []): Promise<Row> => {
      await writeFile(file, JSON.stringify(lite(first, {}, { preconditions: [...before, { atom_id: result.id, adjudication_state: 'settled', ...row }] })));
      return JSON.parse((await runCli(['--file', file, '--run', runDir])).out);
    };
    // The marks of the markup and the end of a line are left out, as in every quote of a source.
    for (const [quote, ref] of [['列一：剩余的数量_总和。', reference], [entry.statement, entry.reference], [result.text, result.reference]]) { const taken = await check({ quote, source_refs: [ref] }); assert.deepEqual([taken.ok, taken.notes], [true, undefined], JSON.stringify(taken.problems)); }

    // The place is the one in the file, also where an earlier row is about the same sentence.
    const other = { atom_id: result.id, adjudication_state: 'missing_prerequisite', summary: '合成前置', source_refs: [entry.reference] };
    const invented = await check({ quote: '列一：已用的数量', summary: '合成', source_refs: [reference, entry.reference] }, [other]);
    assert.deepEqual(invented.problems.map((problem: Row) => [problem.at, problem.code]), [['preconditions[1].quote', 'recompose.quote_not_verbatim']]);
    assert.ok(invented.problems[0].message.includes('quote is "列一：已用的数量", and these words stand in none of the source_refs of the row'), invented.problems[0].message);
    const nowhere = await check({ quote: '列一：剩余的', source_refs: ['src:' + '0'.repeat(64)] });
    assert.deepEqual(nowhere.problems.map((problem: Row) => [problem.at, problem.verdict]), [['preconditions[0].source_refs[0]', 'inconc']]);
    assert.ok(nowhere.problems[0].message.includes(`"src:${'0'.repeat(64)}", whose text could not be read`), nowhere.problems[0].message);
    assert.deepEqual((await check({ quote: '列一：剩余的' })).problems.map((problem: Row) => problem.at), ['preconditions[0].source_refs']);
    // The Hub refuses the whole hand-in for a place that its tree does not have, and the self-check took such a row where the quote stands in another place of it.
    const wrong = entry.reference.replace(/.{3}$/, (end: string) => (end === '000' ? '111' : '000')), away = `tree:${frozen.root}/commands/synthetic/nowhere`;
    for (const [refs, places] of [[[entry.reference, wrong], [1]], [[wrong, away, entry.reference], [0, 1]], [[wrong], [0]]] as const) {
      const { problems } = await check({ quote: entry.statement, source_refs: refs });
      assert.deepEqual(problems.map((problem: Row) => [problem.at, problem.verdict]), places.map((n) => [`preconditions[0].source_refs[${n}]`, 'fail']));
      for (const [n, place] of places.entries()) assert.ok(problems[n].message.includes(`${JSON.stringify(refs[place])}, and the locked tree of this run has no such place`), problems[n].message);
    }
    // Under another root the Hub reads the same place of the locked tree, and what it finds there is not known here.
    const elsewhere = entry.reference.replace(/^tree:.{64}/, `tree:${'9'.repeat(64)}`);
    assert.deepEqual((await check({ quote: entry.statement, source_refs: [elsewhere] })).problems.map((problem: Row) => [problem.at, problem.verdict]), [['preconditions[0].source_refs[0]', 'inconc']]);

    // Without a quote the row is taken, as in the records of earlier packs, and the recomposer is told whose words the writer will take it for.
    const own = await check({ summary: '合成：剩余的就是可用的', source_refs: [reference] });
    assert.deepEqual([own.ok, own.notes.map((note: Row) => note.at)], [true, ['preconditions[0]']]);
    assert.match(own.notes[0].message, /has no quote: the writer of the plan gets its summary as your own words/);
    assert.equal((await check({ ...other })).notes, undefined, 'a condition that has to be set up needs none');
  });
});

test('two sentences of the author that exclude each other are his own words, and the record with them is accepted', async () => {
  await withFrozenRun(async ({ runDir, recDir, frozen }) => {
    const [first] = frozen.items, file = join(recDir, '01.json'), words = first.fields.atoms.map((atom: { text: string }) => atom.text);
    const check = async (sentences: string[]): Promise<Row> => {
      await writeFile(file, JSON.stringify(lite(first, {}, { open_issues: [{ missing: '两句互相排斥', contradicting_sentences: sentences }] })));
      return JSON.parse((await runCli(['--file', file, '--run', runDir])).out);
    };
    assert.equal((await check([words[0], first.fields.path[0]])).ok, true, 'a level of the path is written by the author too');
    const foreign = await check([words[0], '作者没有写过这一句']);
    assert.deepEqual(foreign.problems.map((problem: Row) => problem.at), ['open_issues[0].contradicting_sentences[1]']);
    assert.ok(foreign.problems[0].message.includes('"作者没有写过这一句"'), foreign.problems[0].message);
    assert.deepEqual((await check([words[0], words[0]])).problems.map((problem: Row) => problem.at), ['open_issues[0].contradicting_sentences[1]'], 'one sentence does not exclude itself');
    assert.match((await check([words[0]])).problems[0].message, /^open_issues\[0\]\.contradicting_sentences: 1 item\(s\); expected at least 2/);
  });
});

// In 9 of 75 real records nobody was told what had become of a line of such a note: the recomposer had decided that something else would do, and the plan did that.
test('a new record has a row for each line that the author wrote for a branch, each fault is named with its place, and one that was accepted before there were such rows is taken as it is', async () => {
  await withFrozenRun(async ({ runDir, recDir, frozen }) => {
    const [first, ...others] = structuredClone(frozen.items), file = join(recDir, '01.json'), note = (id: string, text: string, depth: number) => ({ text, reference: `${first.fields.source_ref}/kityminder@1/n/${id}`, node_id: id, depth });
    const entry = (await readFile(join(runDir, 'knowledge/nodes.jsonl'), 'utf8')).split('\n').slice(1).filter(Boolean).flatMap((line) => JSON.parse(line).entries as Row[])[0]!, [a1, a2] = first.fields.atoms.map((atom: Row) => atom.id);
    const LINES = ['探测发到 8081 端口', '每 10 秒探测一次', '只看一侧'], rows = LINES.map((line): Row => ({ line, summary: '合成：这一行要的事' }));
    first.fields.branch_notes = [note('outer', `${LINES[0]}\r\n\n  ${LINES[1]}\n`, 0), note('inner', LINES[2]!, 1)];
    const check = async (extra: Record<string, unknown>, more: string[] = ['--new', 'yes'], items: Row[] = [first, ...others]): Promise<Row> => {
      await writeFile(join(runDir, 'run.json'), JSON.stringify({ ...frozen.run, items }));
      await writeFile(file, JSON.stringify(lite(first, {}, extra)));
      const report = JSON.parse((await runCli(['--file', file, '--run', runDir, ...more])).out);
      for (const problem of report.problems) assertEnglish(problem.message);
      return report;
    };
    const faults = async (branch_conditions: unknown): Promise<Array<[string, string]>> => (await check({ branch_conditions })).problems.map((problem: Row) => [problem.at, problem.message]);

    // A row without a sentence of a source is taken, and the recomposer is told who gets nothing of it. The author's own words are no source on his line. A sentence of the case that says otherwise is something to go by.
    const quoted = { ...rows[0], quote: entry.statement, source_refs: [entry.reference] }, own = { ...rows[2], quote: LINES[2], source_refs: [first.fields.branch_notes[1].reference] };
    for (const [taken, bare] of [[rows, [0, 1, 2]], [[...rows].reverse(), [0, 1, 2]], [[...rows, quoted], [0, 1, 2]], [[{ ...rows[0], line: '“探测发到8081端口”', source_refs: [] }, ...rows.slice(1)], [0, 1, 2]], [[quoted, rows[1], own], [1, 2]], [[quoted, { ...rows[1], replaced_by: a1 }, { ...rows[2], replaced_by: a2 }], []]] as Array<[Row[], number[]]>) {
      const report = await check({ branch_conditions: taken });
      assert.equal(report.ok, true, JSON.stringify(report.problems));
      assert.deepEqual((report.notes ?? []).map(({ at, message }: Row) => [at, message]), bare.map((n) => [`branch_conditions[${n}]`, `branch_conditions[${n}] has no quote from the manual, the command tree or a specification: the writer of the plan gets its summary as your own words, and whoever audits the plan gets nothing of this row`]));
    }
    // A place alone is refused: who audits the plan would get nothing, and the recomposer has the sentence before him.
    const placed = await check({ branch_conditions: [{ ...rows[0], source_refs: [entry.reference] }, { ...rows[1], replaced_by: a1, source_refs: [entry.reference] }, rows[2]] });
    assert.deepEqual(placed.problems.map(({ at, code, message }: Row) => [at, code, message]), [0, 1].map((n) => [`branch_conditions[${n}].quote`, 'recompose.quote_not_verbatim', `branch_conditions[${n}].quote: quote is missing; beside source_refs it takes a sentence of one of these places, word for word`]));
    assert.deepEqual(placed.notes.map((row: Row) => row.at), ['branch_conditions[2]'], 'what is refused is not noted besides');

    // One that leaves the list out: the caller of the check says whether it is new.
    const without = 'branch_conditions has no row for "探测发到 8081 端口", "每 10 秒探测一次", "只看一侧", which the author wrote for the branch; it takes at least one row for each line of fields.branch_notes';
    assert.deepEqual((await check({})).problems.map(({ at, code, verdict, message }: Row) => [at, code, verdict, message]), [['branch_conditions', 'recompose.atom_dropped', 'fail', without]]);
    assert.deepEqual(await faults([]), [['branch_conditions', without]]);
    assert.equal((await check({}, [])).ok, true, 'handed in again under a newer pack, as it was accepted');
    assert.deepEqual((await check({ branch_conditions: rows.slice(1) }, [])).problems.map((problem: Row) => problem.at), ['branch_conditions'], 'a record that has the list has it whole, whoever asks');

    assert.deepEqual(await faults([rows[0], { ...rows[1], line: '每 10 秒' }, rows[2]]), [['branch_conditions', without.replace(/"探测发.*一侧"/, '"每 10 秒探测一次"')],
      ['branch_conditions[1].line', 'branch_conditions[1].line: line is "每 10 秒", which is no line of fields.branch_notes. Allowed: one of "探测发到 8081 端口", "每 10 秒探测一次", "只看一侧"']]);
    assert.deepEqual(await faults([rows[0], rows[1], { ...rows[2], replaced_by: 'a9' }]), [['branch_conditions[2].replaced_by', `branch_conditions[2].replaced_by: replaced_by is "a9", which is no sentence of this case. Allowed: ${a1}, ${a2}`]]);
    assert.deepEqual(await faults([rows[0], { ...rows[1], quote: '合成：没有写过的一句', source_refs: [entry.reference] }, rows[2]]), [['branch_conditions[1].quote', 'branch_conditions[1].quote: quote is "合成：没有写过的一句", and these words stand in none of the source_refs of the row. Quote the source as it stands there; your own words go into summary']]);
    assert.deepEqual(await faults([{ ...rows[0], quote: entry.statement }, rows[1], rows[2]]), [['branch_conditions[0].source_refs', 'branch_conditions[0].source_refs: source_refs is missing; a quote stands beside the reference of the text that it is from']]);
    assert.deepEqual((await faults([{ line: LINES[0] }, { ...rows[1], reason: '合成' }, rows[2]])).map(([at]) => at), ['branch_conditions[0].summary', 'branch_conditions[1].reason']);
    assert.deepEqual(await faults('合成'), [['branch_conditions', 'record 01.json: branch_conditions is "合成". It takes a list of rows']]);

    // A case for whose branches the author wrote nothing.
    assert.equal((await check({}, undefined, frozen.items)).ok, true);
    assert.match((await check({ branch_conditions: [rows[0]] }, undefined, frozen.items)).problems[0].message, /Allowed: no row, because this case has no fields\.branch_notes$/);
    assert.match((await runCli(['--file', file, '--run', runDir, '--new', 'no'])).err, /--new is "no"\. Allowed: --new yes, or no --new/);
  });
});

test('an address that the author did not write is named in the self-check, and his own stays in his command', async () => {
  await withFrozenRun(async ({ runDir, recDir, frozen }) => {
    const file = join(recDir, '01.json'), [first] = structuredClone(frozen.items), action = first.fields.atoms.find((atom: Row) => atom.kind === 'action')!;
    action.text = `${action.text}，再访问 192.0.2.10:8080 和 2001:db8::9`;
    await writeFile(join(runDir, 'run.json'), JSON.stringify({ ...frozen.run, items: [first, ...frozen.items.slice(1)] }));
    const check = async (commands: string[]): Promise<Row> => {
      await writeFile(file, JSON.stringify(lite(first, {}, { adapted: [{ atom_id: action.id, action: 'equivalent_form', commands: ['widget health interval pool1 5', ...commands], equivalence_reason: '合成理由' }] })));
      return JSON.parse((await runCli(['--file', file, '--run', runDir])).out);
    };
    const own = await check(['widget pool add "192.0.2.10/24"', 'widget pool add "2001:db8::9"', 'widget pool add "127.0.0.1"', 'widget pool add "::"']);
    assert.deepEqual([own.ok, own.notes], [true, undefined], JSON.stringify(own));
    const foreign = await check(['widget pool add "http://192.0.2.77:80/a"']);
    assert.equal(foreign.ok, true, 'records with such an address were accepted before');
    assert.deepEqual(foreign.notes.map((note: Row) => [note.file, note.at]), [['01.json', 'adapted[0].commands[1]']]);
    assert.ok(foreign.notes[0].message.includes('has 192.0.2.77, which the author did not write'), foreign.notes[0].message);
    const placeholder = await check(['widget pool add "2001:db8::77"']);
    assert.deepEqual(placeholder.problems.map((problem: Row) => [problem.at, problem.code]), [['adapted[0].commands[1]', 'recompose.bound_to_bed']]);
    // What he wrote once for the whole branch is his too. A recomposer that was told otherwise took its command out of the record.
    first.fields.branch_notes = [{ text: '客户端地址是 192.0.2.77 和 2001:db8::77', reference: first.fields.source_ref + '/kityminder@1/n/note', node: 'n/note', depth: 0 }];
    await writeFile(join(runDir, 'run.json'), JSON.stringify({ ...frozen.run, items: [first, ...frozen.items.slice(1)] }));
    const branch = await check(['widget pool add "192.0.2.77"', 'widget pool add "2001:db8::77"']);
    assert.deepEqual([branch.ok, branch.notes], [true, undefined], JSON.stringify(branch));
  });
});
