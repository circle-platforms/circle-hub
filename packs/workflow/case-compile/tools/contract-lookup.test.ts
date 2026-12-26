import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, { mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import BLOCKS from '../tables/blocks-format.json' with { type: 'json' };
import { contractFixture, hostLiterals, writeContractDownload, type DownloadOptions } from '../testing/contract-lookup-fixture.ts';
import { assertEnglish } from '../testing/english.ts';
import { foreignCommands, shownCommands } from '../testing/shown-commands.ts';
import { draftProblems } from '../functions/draft-shape.ts';
import { main } from './contract-lookup.ts';

const TOOL = fileURLToPath(new URL('./contract-lookup.ts', import.meta.url));
async function run(argv: string[], cwd: string) {
  let stdout = '', stderr = '';
  const code = await main(argv, { out: (t) => { stdout += t; }, err: (t) => { stderr += t; }, cwd });
  return { code, stdout, stderr };
}
async function contractDownload(options: DownloadOptions = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'contract-lookup-'));
  await writeContractDownload(join(dir, 'plan-run'), contractFixture(), options);
  return { dir, run: 'plan-run', file: 'plan-run/run.json' };
}

test('--method, --methods and --block answer from run sources, slots.schema and positive samples', async () => {
  const { dir, run: runDir, file } = await contractDownload();
  try {
    const method = await run(['--run', runDir, '--method', 'widget-host.shell'], dir);
    assert.equal(method.code, 0, method.stderr);
    assert.equal(method.stdout.split('\n')[0], '# Method widget-host.shell [usable]');
    const sources = JSON.parse(await readFile(join(dir, 'plan-run', 'sources.json'), 'utf8')) as Array<{ slot: string; sha256: string }>;
    assert.ok(method.stdout.includes(`(src:${sources.find((r) => r.slot === 'contract')!.sha256}/json@1/p/entries/`));
    for (const literal of hostLiterals().slice(0, 40)) assert.ok(method.stdout.split('\n').includes(literal));
    const methods = await run(['--run', runDir, '--methods', 'widget-seat'], dir);
    assert.equal(methods.code, 0); assert.match(methods.stdout, /^# Object widget-seat: type WidgetSeat, contract status enabled\.\n/);
    assert.match((await run(['--run', runDir, '--method', 'widget-seat.conf'], dir)).stdout, /^# Object widget-seat has no method conf\./m);

    const answers: Array<[string, string]> = [];
    for (const kind of BLOCKS.kinds) answers.push([`--block ${kind.kind}`, (await run(['--run', runDir, '--block', kind.kind], dir)).stdout]);
    answers.push(['--block block_context', (await run(['--run', runDir, '--block', 'block_context'], dir)).stdout], ['--methods widget-seat', methods.stdout], ['--method widget-seat.configure', (await run(['--run', runDir, '--method', 'widget-seat.configure'], dir)).stdout]);
    assert.ok(answers.reduce((n, [, t]) => n + shownCommands(t).length, 0) > 0);
    for (const [label, text] of answers) assert.deepEqual(foreignCommands(text), [], label);
    // Every sample of the pack is shown as a whole draft of the form that a writer hands in.
    const shown = (text: string): Record<string, unknown> => JSON.parse(text.split(/^# A whole draft with it, .*\n/m)[1]!.replace(/^#.*$/gm, '')) as Record<string, unknown>;
    for (const [label, text] of answers.filter(([, t]) => t.includes('# A whole draft with it'))) { const draft = shown(text), kind = label.split(' ')[1]; assert.deepEqual(draftProblems(draft), [], label); assert.ok((draft.blocks as Array<{ kind: string }>).some((block) => block.kind === kind), label); }
    assert.equal(answers.filter(([, t]) => t.includes('# A whole draft with it')).length, BLOCKS.kinds.filter((row) => row.kind !== 'LOOP').length - answers.filter(([, t]) => t.includes('# No synthetic example')).length);

    const config = await run(['--run', runDir, '--block', 'CONFIG'], dir);
    assert.match(config.stdout, /^# Block kind CONFIG: present in frozen plan schema \(run\.json slots\.schema, sha256 [0-9a-f]{12}\); tables\/blocks-format\.json marks it enabled\.\n/);
    assert.match((await run(['--run', runDir, '--block', 'CAPT'], dir)).stdout, /^# Block kinds starting with CAPT: CAPTURE, CAPTURE_COMPARE\.$/m);
    assert.match((await run(['--run', runDir, '--block', 'block_context'], dir)).stdout, /^# Plan member block_context: /m);
    assert.equal((await run(['--run', file, '--block', 'CONFIG'], dir)).code, 1);

    for (const argv of [['--method', 'widget-clock.pause'], ['--methods', 'widget-clock'], ['--block', 'SLEEP']]) {
      const proc = spawnSync(process.execPath, [TOOL, '--run', runDir, ...argv], { cwd: dir, encoding: 'utf8', env: { NODE_NO_WARNINGS: '1' }, timeout: 30_000 });
      assert.equal(proc.status, 0, proc.stderr); assert.match(proc.stdout, /^# (Method|Object|Block kind) /);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('--method without manifest and tampered/invalid inputs enforce closed error categories', async () => {
  const plain = await contractDownload({ withoutManifest: true });
  try {
    const r = await run(['--run', plain.run, '--method', 'widget-seat.configure'], plain.dir);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /^# Ref: contract entry contract\.json \/entries\/\d+; allowed profile\.json \/allowed\/\d+; seat profile\.json \/seats\/0; device inventory\.json \/beds\/0\/devices\/\d+\.$/m);
  } finally { await rm(plain.dir, { recursive: true, force: true }); }

  const refuse = async (opts: DownloadOptions, argv: string[], pattern: RegExp, after?: (dir: string) => Promise<void>) => {
    const { dir, run: runDir } = await contractDownload(opts);
    try {
      if (after) await after(dir);
      const r = await run(['--run', runDir, ...argv], dir);
      assert.equal(r.code, 1); assert.equal(r.stdout, ''); assert.match(r.stderr, pattern, r.stderr);
      return r.stderr;
    } finally { await rm(dir, { recursive: true, force: true }); }
  };
  assertEnglish(await refuse({ tamper: 'contract' }, ['--method', 'widget-seat.configure'], /^Invalid parameters: The bytes of sources\/(?:contract|profile)\.json do not have the digest/));
  assertEnglish(await refuse({ tamper: 'profile' }, ['--methods', 'widget-seat'], /^Invalid parameters: The bytes of sources\/(?:contract|profile)\.json do not have the digest/));
  assertEnglish(await refuse({}, ['--method', 'widget-seat.configure'], /^Not found: .*sources[\\/]contract\.json/, (d) => rm(join(d, 'plan-run', 'sources', 'contract.json'))));
  assertEnglish(await refuse({ withoutSlots: true }, ['--block', 'CONFIG'], /^Invalid parameters: run\.json is missing frozen slots\.schema/));
  assertEnglish(await refuse({}, ['--method', 'nothing'], /^Invalid parameters: --method expects <object>\.<method>/));
  assertEnglish(await refuse({}, ['--methods', 'widget-seat.configure'], /^Invalid parameters: --methods expects a contract object name/));
  assertEnglish(await refuse({}, ['--block', 'CAP TURE'], /^Invalid parameters: --block expects a block kind or plan member name/));
  for (const [slot, says] of [['contract', /^Invalid parameters: .*not a valid frozen contract: \/schema /], ['inventory', /^Invalid parameters: .*not a valid test-environment inventory: \/schema /]] as const) assertEnglish(await refuse({}, ['--method', 'widget-seat.configure'], says, async (d) => {
    const bytes = Buffer.from(JSON.stringify({ not: 'a contract' })), digest = createHash('sha256').update(bytes).digest('hex');
    await writeFile(join(d, 'plan-run', 'sources', `${slot}.json`), bytes);
    const m = JSON.parse(await readFile(join(d, 'plan-run', 'sources.json'), 'utf8')) as Array<{ slot: string; sha256: string; reference: string }>;
    for (const row of m) if (row.slot === slot) { row.sha256 = digest; row.reference = `src:${digest}`; }
    await writeFile(join(d, 'plan-run', 'sources.json'), JSON.stringify(m));
  }));
});

test('several queries keep each single result in order, including duplicates, with the same source reads as one', async t => {
  const { dir, run: runDir } = await contractDownload();
  const opens = t.mock.method(fs, 'open'), reads = t.mock.method(fs, 'readFile');
  syncBuiltinESMExports();
  t.after(async () => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await rm(dir, { recursive: true, force: true });
  });
  const files = () => [...opens.mock.calls, ...reads.mock.calls].map(call => basename(String(call.arguments[0]))).sort();
  for (const [flag, first, second] of [['--method', 'widget-seat.configure', 'widget-seat.spare'], ['--methods', 'widget-seat', 'widget-host']]) {
    opens.mock.resetCalls(); reads.mock.resetCalls();
    const a = await run(['--run', runDir, flag, first], dir);
    const one = files();
    assert.equal(one.filter(file => file === 'run.json').length, 1);
    for (const file of ['sources.json', 'contract.json', 'profile.json', 'inventory.json']) assert.equal(one.filter(name => name === file).length, 1);
    const b = await run(['--run', runDir, flag, second], dir);
    assert.equal(a.code, 0); assert.equal(b.code, 0);
    opens.mock.resetCalls(); reads.mock.resetCalls();
    const queries = [second, first, first, second, second, first, second, first];
    const batch = await run(['--run', runDir, ...queries.flatMap(value => [flag, value])], dir);
    assert.deepEqual(files(), one);
    assert.equal(batch.code, 0, batch.stderr);
    assert.equal(batch.stderr, '');
    assert.equal(batch.stdout, queries.map((value, i) => `[${i + 1}/8 ${flag}]\n${value === first ? a.stdout : b.stdout}`).join(''));
  }
});

test('invalid members return their refusal in place and leave later results available', async t => {
  const { dir, run: runDir } = await contractDownload({ withoutManifest: true });
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [flag, good, bad] of [['--method', 'widget-seat.conf', 'nothing'], ['--methods', 'widget-seat', 'widget-seat.configure']]) {
    const single = await run(['--run', runDir, flag, good], dir);
    const refused = await run(['--run', runDir, flag, bad], dir);
    assert.equal(single.code, 0); assert.equal(refused.code, 1);
    const batch = await run([flag, good, '--run', runDir, flag, bad, flag, good], dir);
    assert.equal(batch.code, 1);
    assert.equal(batch.stderr, '');
    assert.equal(batch.stdout, `[1/3 ${flag}]\n${single.stdout}[2/3 ${flag}]\n${refused.stderr}[3/3 ${flag}]\n${single.stdout}`);
  }
});

test('the three forms may be mixed and repeated in any order; malformed arguments refuse the entire call', async t => {
  const { dir, run: runDir } = await contractDownload();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const method = ['--method', 'widget-seat.configure'], methods = ['--methods', 'widget-seat'], block = ['--block', 'CONFIG'];
  const many = await run(['--run', runDir, ...Array(9).fill(method).flat()], dir);
  assert.equal(many.code, 0, many.stderr);
  assert.equal(many.stdout.split('\n').filter(line => /^\[\d+\/9 --method\]$/.test(line)).length, 9);
  const mixed = await run(['--run', runDir, ...method, ...block, ...methods, ...block], dir);
  assert.equal(mixed.code, 0, mixed.stderr);
  assert.deepEqual(mixed.stdout.split('\n').filter(line => /^\[\d\/4 --\w+\]$/.test(line)), ['[1/4 --method]', '[2/4 --block]', '[3/4 --methods]', '[4/4 --block]']);
  for (const args of [
    [...method, '--run', runDir], [...method, '--method'],
    [...methods, '--methods', '--methods', 'widget-host'], [...methods, '--methods=widget-host'],
    [...method, '--other', 'widget-host'], [...method, 'widget-host.shell'], [],
  ]) {
    const result = await run(['--run', runDir, ...args], dir);
    assert.equal(result.code, 1, args.join(' '));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Invalid parameters: /); assertEnglish(result.stderr);
  }
});

test('a tampered or linked common source blocks every query before output', async t => {
  const { dir, run: runDir } = await contractDownload({ tamper: 'inventory' });
  t.after(() => rm(dir, { recursive: true, force: true }));
  const argv = ['--run', runDir, '--methods', 'widget-seat', '--methods', 'widget-host'];
  const changed = await run(argv, dir);
  assert.equal(changed.code, 1); assert.equal(changed.stdout, ''); assert.match(changed.stderr, /^Invalid parameters: The bytes of sources\/inventory\.json /);
  await writeContractDownload(join(dir, runDir));
  const file = join(dir, runDir, 'sources', 'contract.json'), outside = join(dir, 'contract.json');
  await rename(file, outside);
  await symlink(outside, file);
  const linked = await run(argv, dir);
  assert.equal(linked.code, 1); assert.equal(linked.stdout, ''); assert.match(linked.stderr, /^Invalid parameters: The source list points to a symbolic link: sources\/contract\.json\. /);
});
