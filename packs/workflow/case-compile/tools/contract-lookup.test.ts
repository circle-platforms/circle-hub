import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import BLOCKS from '../tables/blocks-format.json' with { type: 'json' };
import { contractFixture, hostLiterals, writeContractDownload, type DownloadOptions } from '../testing/contract-lookup-fixture.ts';
import { foreignCommands, shownCommands } from '../testing/shown-commands.ts';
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
    assert.equal(method.stdout.split('\n')[0], '# Method widget-host.shell: The contract enables it, this profile opens it, and a plan may call it.');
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
    assert.ok(answers.find(([l]) => l === '--block SELECT_CELL')![1].split('\n').some((l) => l.startsWith('{"kind":"SELECT_CELL"') && l.includes('"separator":"|"')));

    const config = await run(['--run', runDir, '--block', 'CONFIG'], dir);
    assert.match(config.stdout, /^# Block kind CONFIG: The plan structure frozen for this run \(run\.json slots\.schema, digest [0-9a-f]{12}\) includes it\. The block table \(tables\/blocks-format\.json\) marks it enabled\.\n/);
    const sample = JSON.parse(await readFile(new URL('../samples/positive/typed-block-CONFIG.json', import.meta.url), 'utf8')) as { subject: { data: { blocks: Array<{ kind: string }> } } };
    assert.ok(config.stdout.split('\n').includes(JSON.stringify(sample.subject.data.blocks.find((r) => r.kind === 'CONFIG')!)));
    assert.match((await run(['--run', runDir, '--block', 'CAPT'], dir)).stdout, /^# Block kinds starting with CAPT: CAPTURE, CAPTURE_COMPARE\.$/m);
    assert.match((await run(['--run', runDir, '--block', 'block_context'], dir)).stdout, /^# Plan member block_context:/m);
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
    assert.match(r.stdout, /^# Sources: contract entry contract\.json at \/entries\/\d+; opened entry profile\.json at \/allowed\/\d+; seat profile\.json at \/seats\/0; device inventory\.json at \/beds\/0\/devices\/\d+\.$/m);
  } finally { await rm(plain.dir, { recursive: true, force: true }); }

  const refuse = async (opts: DownloadOptions, argv: string[], pattern: RegExp, after?: (dir: string) => Promise<void>) => {
    const { dir, run: runDir } = await contractDownload(opts);
    try {
      if (after) await after(dir);
      const r = await run(['--run', runDir, ...argv], dir);
      assert.equal(r.code, 1); assert.equal(r.stdout, ''); assert.match(r.stderr, pattern, r.stderr);
      assert.ok(/^(参数无效|无权限|不存在|已被占用|暂时不可用)：/.test(r.stderr));
    } finally { await rm(dir, { recursive: true, force: true }); }
  };
  await refuse({ tamper: 'contract' }, ['--method', 'widget-seat.configure'], /^参数无效：来源文件与清单摘要不一致/);
  await refuse({ tamper: 'profile' }, ['--methods', 'widget-seat'], /^参数无效：来源文件与清单摘要不一致/);
  await refuse({}, ['--method', 'widget-seat.configure'], /^不存在：.*sources[\\/]contract\.json/, (d) => rm(join(d, 'plan-run', 'sources', 'contract.json')));
  await refuse({ withoutSlots: true }, ['--block', 'CONFIG'], /^参数无效：run\.json has no frozen slots\.schema/);
  await refuse({}, ['--method', 'nothing'], /^参数无效：--method must be <对象>\.<方法>/);
  await refuse({}, ['--methods', 'widget-seat.configure'], /^参数无效：--methods takes one object name/);
  await refuse({}, ['--block', 'CAP TURE'], /^参数无效：--block is a block-kind name/);
  await refuse({}, ['--method', 'widget-seat.configure'], /^参数无效：.*frozen contract/, async (d) => {
    const bytes = Buffer.from(JSON.stringify({ not: 'a contract' })), digest = createHash('sha256').update(bytes).digest('hex');
    await writeFile(join(d, 'plan-run', 'sources', 'contract.json'), bytes);
    const m = JSON.parse(await readFile(join(d, 'plan-run', 'sources.json'), 'utf8')) as Array<{ slot: string; sha256: string; reference: string }>;
    for (const row of m) if (row.slot === 'contract') { row.sha256 = digest; row.reference = `src:${digest}`; }
    await writeFile(join(d, 'plan-run', 'sources.json'), JSON.stringify(m));
  });
});
