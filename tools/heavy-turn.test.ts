import '../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { getPriority, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { heldAbove, localWidth, whoIsAtWork } from './heavy-turn.ts';

const MODULE = JSON.stringify(new URL('./heavy-turn.ts', import.meta.url).href);
const LOCK = process.platform === 'darwin' ? ['/usr/bin/lockf', '-k'] : ['flock'];

/** A process that takes its turn, says so, and goes on until it is told to end or killed. It says what the lines of others would tell it, too. */
function runner(what: string, file: string, extra: Record<string, string> = {}, before: readonly string[] = []) {
  const { CI, HUB_TEST_TURN, ...env } = process.env;
  const program = `const { takeTurn } = await import(${MODULE}); await takeTurn(${JSON.stringify(what)}, ${JSON.stringify(file)}); console.log('begins ' + (await import('node:os')).getPriority()); process.stdin.on('end', () => {}).resume();`;
  const [command, ...args] = [...before, process.execPath, '--input-type=module', '-e', program];
  const child = spawn(command!, args, { env: { ...env, ...extra }, stdio: ['pipe', 'pipe', 'pipe'] });
  const said = { out: '', err: '' };
  child.stdout.on('data', (chunk) => { said.out += chunk; });
  child.stderr.on('data', (chunk) => { said.err += chunk; });
  const until = async (seen: () => boolean, ms = 20_000): Promise<boolean> => { for (const began = Date.now(); Date.now() - began < ms;) { if (seen()) return true; await new Promise((done) => setTimeout(done, 25)); } return seen(); };
  return { child, said, begins: (ms?: number) => until(() => said.out.includes('begins'), ms), says: (text: RegExp) => until(() => text.test(said.err)), end: () => { child.stdin.end(); return new Promise((done) => child.once('close', done)); } };
}

test('of two heavy runs the second waits, says for whom, and begins when the first has ended, also when that one is killed', { skip: !existsSync(LOCK[0]!) && process.platform === 'darwin' && 'no lockf here' }, async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'turn-')), 'heavy.lock');
  for (const how of ['ends', 'is killed'] as const) {
    const first = runner('the first run', file);
    assert.ok(await first.begins(), first.said.err);
    const second = runner('the second run', file);
    assert.ok(await second.says(/waiting for the heavy test run .*: the first run, process \d+, since \d\d:\d\d:\d\d, in /), second.said.err);
    assert.equal(second.said.out, '');
    if (how === 'ends') await first.end(); else first.child.kill('SIGKILL');
    assert.ok(await second.begins(), how);
    await second.end();
  }
});

test('a run gives way to whoever works at the machine, and what it starts has its turn', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'turn-')), 'heavy.lock');
  const first = runner('the first run', file);
  try {
    assert.ok(await first.begins());
    // A process that is started with a still lower priority keeps it.
    assert.match(first.said.out, new RegExp(`begins ${Math.max(10, getPriority())}\\b`));
    const inner = runner('started by the first', file, { HUB_TEST_TURN: String(first.child.pid) });
    try { assert.ok(await inner.begins(5000), 'a runner that another one has started does not wait for it'); } finally { await inner.end(); }
  } finally { await first.end(); }
});

test('CI does not wait, and neither does a run whose caller holds the lock', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'turn-')), 'heavy.lock');
  const called = runner('called under the lock', file, {}, [...LOCK, file]);
  assert.ok(await called.begins(10_000), called.said.err);
  const inCi = runner('a CI job', file, { CI: 'true' });
  assert.ok(await inCi.begins(10_000));
  assert.equal(inCi.said.out, `begins ${getPriority()}\n`);
  await Promise.all([called.end(), inCi.end()]);
  assert.equal(existsSync(`${file}.who`), false);
});

test('only a lock on the same file, held by a process above, counts as the turn of a run', () => {
  const above: Record<number, { parent: number; command: string }> = {
    40: { parent: 30, command: 'node tools/run-unit-tests.ts' }, 30: { parent: 20, command: 'npm run test:unit' }, 20: { parent: 10, command: '/usr/bin/lockf -k /a/heavy.lock npm run test:unit' }, 10: { parent: 1, command: 'zsh' },
  };
  assert.equal(heldAbove('/a/heavy.lock', 40, (pid) => above[pid]), true);
  assert.equal(heldAbove('/b/heavy.lock', 40, (pid) => above[pid]), false);
  assert.equal(heldAbove('/a/heavy.lock', 20, (pid) => above[pid]), false);
  assert.equal(heldAbove('/a/heavy.lock', 99, (pid) => above[pid]), false);
});

test('a run that was killed is not named as the one at work', async () => {
  const note = join(mkdtempSync(join(tmpdir(), 'turn-')), 'heavy.lock.who');
  assert.equal(whoIsAtWork(note), '');
  writeFileSync(note, `the first run, process ${process.pid}, since 10:00:00, in /a\n`);
  assert.equal(whoIsAtWork(note), `the first run, process ${process.pid}, since 10:00:00, in /a`);
  const ended = spawn(process.execPath, ['-e', '0']);
  await new Promise((done) => ended.once('close', done));
  writeFileSync(note, `the first run, process ${ended.pid}, since 10:00:00, in /a\n`);
  assert.equal(whoIsAtWork(note), '');
});

test('a local run leaves half of the cores and one more, and is never narrower than two', () => {
  assert.deepEqual([2, 4, 8, 10, 12, 16, 24].map((cores) => localWidth(cores)), [2, 2, 3, 4, 5, 7, 11]);
  for (const runnerFile of ['run-unit-tests.ts', 'run-acceptance-tests.ts', 'run-guarded-tests.ts', 'run-quick-tests.ts']) assert.match(readFileSync(new URL(`./${runnerFile}`, import.meta.url), 'utf8'), /await takeTurn\(/, runnerFile);
});
