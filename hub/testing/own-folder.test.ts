import './own-folder.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const MODULE = JSON.stringify(new URL('./own-folder.ts', import.meta.url).href);
/** A process that imports the module, leaves a folder with a file under tmpdir(), says where, and then does `then`. */
const program = (then: string): string => `await import(${MODULE}); const os = await import('node:os'), fs = await import('node:fs'), path = await import('node:path');
const made = fs.mkdtempSync(path.join(os.tmpdir(), 'left-')); fs.writeFileSync(path.join(made, 'file'), 'x'); process.chdir(made); console.log(made); ${then}`;

/** Runs it under a temporary folder of this test, and gives back what it said and how it ended, once what it made is gone. It is killed when it has said `after` lines. */
async function run(then: string, under: string, kill?: NodeJS.Signals, after = 1): Promise<{ made: string; said: string[]; ended: number | NodeJS.Signals | null }> {
  const child = spawn(process.execPath, ['--input-type=module', '-e', program(then)], { env: { ...process.env, TMPDIR: under }, stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  child.stdout.on('data', (chunk) => { out += chunk; if (kill && out.split('\n').length > after) child.kill(kill); });
  const ended = await new Promise<number | NodeJS.Signals | null>((done) => child.once('close', (code, signal) => done(code ?? signal)));
  const said = out.trim().split('\n'), made = said[0]!;
  // The folder goes right after the process has. The bound is for one that never does.
  for (let waits = 0; existsSync(dirname(made)) && waits < 200; waits++) await new Promise((done) => setTimeout(done, 50));
  return { made, said, ended };
}

test('what a process makes under the temporary folder goes when it ends, also after a failure, an interruption or a kill, and nothing else goes', async (t) => {
  // Short, so that the folders are made in it (see the test below).
  const under = mkdtempSync('/tmp/own-');
  t.after(() => rmSync(under, { recursive: true, force: true }));
  mkdtempSync(join(under, 'of-another-'));
  const before = readdirSync(under);
  for (const [then, kill, ended] of [['', undefined, 0], ['throw new Error("synthetic")', undefined, 1], ['process.exit(3)', undefined, 3], ['setInterval(() => {}, 1000)', 'SIGINT', 'SIGINT'], ['setInterval(() => {}, 1000)', 'SIGKILL', 'SIGKILL']] as Array<[string, NodeJS.Signals | undefined, number | string]>) {
    const one = await run(then, under, kill);
    assert.equal(one.ended, ended, then);
    assert.equal(dirname(dirname(one.made)), under);
    assert.deepEqual(readdirSync(under), before, then + ' ' + kill);
  }
});

test('what the processes of a killed run go on making there goes too', async (t) => {
  const under = mkdtempSync('/tmp/own-');
  t.after(() => rmSync(under, { recursive: true, force: true }));
  // As the test files of a runner that is killed: they are not told, and work on. This one shares the output, so that run() waits for its end.
  const working = `const fs = require('node:fs'), path = require('node:path'); console.log('at work'); let n = 0;
    const more = setInterval(() => { try { fs.mkdirSync(path.join(process.env.TMPDIR, 'more-' + n++, 'inner'), { recursive: true }); } catch {} }, 1); setTimeout(() => clearInterval(more), 1500);`;
  const { ended } = await run(`(await import('node:child_process')).spawn(process.execPath, ['-e', ${JSON.stringify(working)}], { stdio: ['ignore', 'inherit', 'ignore'] }); setInterval(() => {}, 1000)`, under, 'SIGKILL', 2);
  assert.deepEqual([ended, readdirSync(under)], ['SIGKILL', []]);
});

test('a test process that a killed run had started ends with it, before the folder it works in is gone', { timeout: 60_000 }, async (t) => {
  const under = mkdtempSync('/tmp/own-'), pid = join(under, 'pid');
  t.after(() => { try { process.kill(Number(readFileSync(pid, 'utf8')), 'SIGKILL'); } catch { /* it has ended */ } rmSync(under, { recursive: true, force: true }); });
  // As the tests of the packs do: a working directory in the folder, and paths from there. Once that directory is gone, node goes on making this one for ever.
  const working = `await import(${MODULE}); const os = await import('node:os'), fs = await import('node:fs'), path = await import('node:path');
    process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), 'work-'))); fs.writeFileSync(${JSON.stringify(pid)}, String(process.pid)); console.log('at work');
    for (let n = 0; ; n++) { await fs.promises.mkdir(path.join('a' + n, 'b'), { recursive: true }); await new Promise((done) => setTimeout(done, 5)); }`;
  const { ended } = await run(`(await import('node:child_process')).spawn(process.execPath, ['--input-type=module', '-e', ${JSON.stringify(working)}], { stdio: ['ignore', 'inherit', 'ignore'] }); setInterval(() => {}, 1000)`, under, 'SIGKILL', 2);
  assert.deepEqual([ended, readdirSync(under)], ['SIGKILL', ['pid']]);
});

test('a child has the folder of the process that started it, and a folder that is too deep for a Unix socket is not made deeper', async (t) => {
  const under = mkdtempSync('/tmp/own-');
  t.after(() => rmSync(under, { recursive: true, force: true }));
  const { made, said } = await run(`const { spawnSync } = await import('node:child_process'); process.stdout.write(spawnSync(process.execPath, ['--input-type=module', '-e', ${JSON.stringify(`await import(${MODULE}); console.log((await import('node:os')).tmpdir())`)}], { encoding: 'utf8' }).stdout);`, under);
  assert.deepEqual(said, [made, dirname(made)]);
  const deep = mkdtempSync(join(under, 'x'.repeat(60)));
  assert.match((await run('', deep)).made, /^\/tmp\/hub-tests-[^/]+\/left-/);
});

test('directories nobody can write to go too, as the Hub makes them of a pack, and what they point to outside keeps its content and its mode', async (t) => {
  const under = mkdtempSync('/tmp/own-'), outside = join(under, 'outside'), file = join(outside, 'file');
  t.after(() => { chmodSync(outside, 0o700); rmSync(under, { recursive: true, force: true }); });
  mkdirSync(outside); writeFileSync(file, 'kept'); chmodSync(file, 0o400); chmodSync(outside, 0o500);
  const { made } = await run(`const outside = ${JSON.stringify(outside)}, pack = path.join(made, 'pack', 'tools'), shut = path.join(made, 'shut');
    fs.mkdirSync(pack, { recursive: true }); fs.linkSync(path.join(outside, 'file'), path.join(pack, 'linked')); fs.symlinkSync(outside, path.join(pack, 'pointed'));
    fs.mkdirSync(path.join(shut, 'inner'), { recursive: true }); fs.writeFileSync(path.join(shut, 'inner', 'file'), 'x');
    fs.chmodSync(pack, 0o500); fs.chmodSync(path.dirname(pack), 0o500); fs.chmodSync(shut, 0);`, under);
  assert.equal(existsSync(dirname(made)), false);
  assert.deepEqual([readdirSync(under), readFileSync(file, 'utf8'), statSync(file).mode & 0o777, statSync(outside).mode & 0o777], [['outside'], 'kept', 0o400, 0o500]);
});
