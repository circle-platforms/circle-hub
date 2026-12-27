// One heavy test run at a time on a machine. The runners in this folder wait here for their turn before they start anything, keep to half of the cores and leave the others to whoever works at the
// machine. On 2026-12-25 several sessions had each started a whole run: both machines stood at 100% CPU with their swap in use, and every run took several times as long as it takes alone.
// The turn is a lock on one file. The system itself releases it when its holder ends, however that ends: a small shell holds it (lockf on macOS, flock on Linux) and ends with the input this process
// gives it. A run whose caller holds the same lock (`lockf -k <file> npm run test:unit`) has its turn already. CI gives every job a machine of its own and does not wait.
// The turn ends with cleaning up. A runner removes its own temporary folder (hub/testing/own-folder.ts); what the session made beside it for the run, such as a folder given as TMPDIR, copies or the database
// of a run that was killed, it removes itself at once, and nothing that another session made: on 2026-12-27 such folders had left one machine 11 GB of its disk.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Socket } from 'node:net';
import { availableParallelism, setPriority } from 'node:os';
import { dirname } from 'node:path';

/** Every session and every checkout on a machine has to name the same file, so it is in none of their folders. */
export const TURN_FILE = process.env.HUB_TEST_TURN_FILE ?? (process.platform === 'darwin' ? '/Users/Shared/ht/heavy.lock' : '/tmp/circle-hub-heavy-tests.lock');
/** Set for all that a run starts: a runner that is started by another one is part of that one's turn. */
const TAKEN = 'HUB_TEST_TURN';
/** A choice of tests that takes less than this, in worker seconds, is started at once beside whatever is at work. */
export const LIGHT_SECONDS = 120;

/** How many test files a local run works on side by side: one less than half of the cores, as its PostgreSQL and the Hubs it starts want some too. */
export function localWidth(cores: number = availableParallelism()): number {
  return Math.max(2, Math.floor(cores / 2) - 1);
}

interface Row { parent: number; command: string }
/** Whether one of the processes above `pid` is a lockf or flock on this file. */
export function heldAbove(file: string, pid: number, row: (pid: number) => Row | undefined): boolean {
  for (let at = pid, steps = 0; at > 1 && steps < 64; steps++) {
    const one = row(at);
    if (!one) return false;
    if (at !== pid && /(?:^|\/)(?:lockf|flock)\s/.test(one.command) && one.command.split(/\s+/).includes(file)) return true;
    at = one.parent;
  }
  return false;
}

function processRow(pid: number): Row | undefined {
  try {
    const [, parent, command] = /^\s*(\d+)\s+(.*)$/s.exec(execFileSync('ps', ['-o', 'ppid=,command=', '-p', String(pid)], { encoding: 'utf8' }).trim()) ?? [];
    return parent === undefined ? undefined : { parent: Number(parent), command: command ?? '' };
  } catch {
    return undefined;
  }
}

/** What the run at work wrote about itself; empty when that run was killed, or when the one at work was started with lockf by hand and wrote nothing. */
export function whoIsAtWork(note: string): string {
  try {
    const said = readFileSync(note, 'utf8').trim(), pid = Number(/, process (\d+),/.exec(said)?.[1]);
    process.kill(pid, 0);
    return said;
  } catch {
    return '';
  }
}

/** Waits until this run may start. `what` is what others read while they wait for it. */
export async function takeTurn(what: string, file: string = TURN_FILE, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (env.CI || env[TAKEN]) return;
  env[TAKEN] = String(process.pid);
  // Whatever a run starts has its priority: the machine stays usable while it works.
  try { setPriority(10); } catch { /* the run is as good without it */ }
  if (heldAbove(file, process.pid, processRow)) return;
  try { mkdirSync(dirname(file), { recursive: true }); } catch { /* the lock says below that it cannot be had */ }
  const note = `${file}.who`, [command, options] = process.platform === 'darwin' ? ['/usr/bin/lockf', ['-k']] : ['flock', []];
  const holder = spawn(command, [...options, file, '/bin/sh', '-c', 'echo taken; exec cat > /dev/null'], { stdio: ['pipe', 'pipe', 'ignore'], detached: true });
  const asked = performance.now();
  const waiting = setTimeout(() => {
    const who = whoIsAtWork(note);
    process.stderr.write(`waiting for the heavy test run that is at work on this machine${who && `: ${who}`}\n`);
  }, 1000);
  const taken = await new Promise<boolean>((done) => {
    holder.once('error', () => done(false));
    holder.once('exit', () => done(false));
    holder.stdout.once('data', () => done(true));
  });
  clearTimeout(waiting);
  if (!taken) {
    process.stderr.write(`no turn could be taken on ${file}: this run starts beside whatever is at work\n`);
    return;
  }
  if (performance.now() - asked > 1000) process.stderr.write(`its turn after ${((performance.now() - asked) / 1000).toFixed(0)} s\n`);
  try { writeFileSync(note, `${what}, process ${process.pid}, since ${new Date().toTimeString().slice(0, 8)}, in ${process.cwd()}\n`); } catch { /* only for those who wait */ }
  process.once('exit', () => rmSync(note, { force: true }));
  // The holder ends with this process and does not keep it from ending.
  holder.unref();
  (holder.stdin as unknown as Socket).unref();
  (holder.stdout as unknown as Socket).unref();
}
