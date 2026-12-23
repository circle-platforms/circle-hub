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
    assert.match(rFull.out, /full recompose-record@2 shape is not accepted/);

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
    assert.ok(refused[0].message.includes('slots (/expected_results/slots/0/knowledge_location): got "has_knowledge"'), refused[0].message);
    assert.ok(refused[0].message.includes('"has_verification_knowledge" | "recomposable_from_elsewhere" | "genuinely_missing"'), refused[0].message);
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
