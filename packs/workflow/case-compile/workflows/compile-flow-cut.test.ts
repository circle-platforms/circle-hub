// A compile that is stopped in the middle of a write goes on at the next start, wherever that was. Each write of the pack's own tools is cut in half once, as a
// killed process or a full disk leaves it: nothing after it is written in that launch, and the compile is started again.
//
// On 2026-12-23 a review that did this found the one place where every later start failed: a renewal that had half written a carried plan over the finished one.
// The writes are cut through node:fs/promises, so this file has a process of its own.
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { autoidOf, makeWorld, startArgs } from '../testing/flow-bench.ts';

const real = { writeFile: fsp.writeFile, copyFile: fsp.copyFile, rename: fsp.rename, rm: fsp.rm, mkdir: fsp.mkdir };
/** `at`: the write that is cut, counted from 1; `off`: nothing is written any more in this launch; `cut`: what was being written. */
const power = { off: false, at: 0, writes: 0, cut: '' };
const OFF = 'the machine is off';
/** Whether the tools of the pack write, and not the bench, which stands in for the devices, the Hub and the subagents. */
const byThePack = (): boolean => /\/case-compile\/(functions|tools)\//.test((new Error().stack ?? '').split('\n').find((line) => line.includes('/case-compile/') && !line.includes('compile-flow-cut')) ?? '');
async function written(path: string, bytes: () => Promise<Uint8Array>, options: unknown, whole: () => Promise<void>): Promise<void> {
  if (power.off) throw new Error(OFF);
  if (!byThePack() || ++power.writes !== power.at) return whole();
  power.off = true; power.cut = path;
  const all = await bytes();
  await real.writeFile(path, all.subarray(0, Math.floor(all.length / 2)), options as { mode?: number });
  throw new Error(OFF);
}
Object.assign(fsp, {
  writeFile: (path: string, data: string | Uint8Array, options?: { mode?: number }) => written(path, async () => Buffer.from(data as string), options, () => real.writeFile(path, data, options)),
  copyFile: (source: string, path: string, mode?: number) => written(path, () => fsp.readFile(source), undefined, () => real.copyFile(source, path, mode)),
  ...Object.fromEntries((['rename', 'rm', 'mkdir'] as const).map((name) => [name, async (...words: unknown[]) => { if (power.off) throw new Error(OFF); return (real[name] as (...given: unknown[]) => Promise<unknown>)(...words); }])),
});
syncBuiltinESMExports();

/** One compile of two cases with a rework, delivered, and gone on with under a new pack; `at` is the write that is cut. Returns how the last launch ended. */
async function compile(at: number): Promise<{ ended: string; writes: number; cut: string }> {
  Object.assign(power, { off: false, at, writes: 0, cut: '' });
  const state = (): { plan_run?: string; renewed?: number } => { try { return JSON.parse(readFileSync('pipeline.json', 'utf8')); } catch { return {}; } };
  let updated = false;
  const w = await makeWorld({ cases: 2, batchSize: 1, verdict: (run, autoid) => (run === 1 && autoid === autoidOf(0) ? 'fail' : 'pass'),
    // The Hub is asked of the runs the state names, and answers for those.
    intercept: (tool, words) => (tool === 'pipeline.ts' && words[0] === 'inputs' ? { code: 0, output: JSON.stringify({ schema: 'compile-inputs@1', changed: updated && !state().renewed ? [{ run: state().plan_run, what: 'pack' }] : [], unknown: [] }) } : undefined) });
  const folder = process.cwd();
  let ended = '';
  for (const phase of ['first', 'renewed']) {
    updated = phase === 'renewed';
    for (let launch = 0; launch < 4; launch++) {
      const said = await w.run(startArgs()).catch((error: Error) => ({ status: 'threw', reason: error.message }));
      if (power.off) { power.off = false; continue; }
      ended = said.status === 'done' ? 'done' : `${phase}: ${said.status}: ${String(said.reason)}`;
      if (ended === 'done') break;
    }
    if (ended !== 'done') break;
  }
  process.chdir('/'); rmSync(folder, { recursive: true, force: true });
  return { ended, writes: power.writes, cut: power.cut };
}

test('a compile that was stopped in the middle of any write of its tools goes on at the next start', { timeout: 300_000 }, async () => {
  const whole = await compile(0);
  assert.deepEqual([whole.ended, whole.writes > 40], ['done', true], JSON.stringify(whole));
  const stuck: string[] = [];
  for (let at = 1; at <= whole.writes; at++) { const one = await compile(at); assert.notEqual(one.cut, '', String(at)); if (one.ended !== 'done') stuck.push(`${one.cut}: ${one.ended}`); }
  assert.deepEqual(stuck, []);
});
