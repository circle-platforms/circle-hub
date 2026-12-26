// Cuts one write of the pack's own code in half, as a killed process or a full disk leaves it, and lets nothing after it be written until the machine is on again.
// The writes are cut through node:fs/promises, so a test file that imports this has a process of its own.
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';

const real = { writeFile: fsp.writeFile, copyFile: fsp.copyFile, rename: fsp.rename, rm: fsp.rm, mkdir: fsp.mkdir };
/** `at`: the write that is cut, counted from 1, or 0 for none; `off`: nothing is written any more; `cut`: what was being written. */
export const power = { off: false, at: 0, writes: 0, cut: '' };
export const cutAt = (at: number): void => { Object.assign(power, { off: false, at, writes: 0, cut: '' }); };
const OFF = 'the machine is off';
/** Whether the functions and tools of the pack write, and not a test or the harness, which stand in for the devices, the Hub and the subagents. */
const byThePack = (): boolean => /\/case-compile\/(recompose\/)?(functions|tools)\//.test((new Error().stack ?? '').split('\n').find((line) => line.includes('/case-compile/') && !line.includes('testing/power')) ?? '');
async function written(path: string, bytes: () => Promise<Uint8Array>, options: unknown, whole: () => Promise<void>): Promise<void> {
  if (power.off) throw new Error(OFF);
  if (!byThePack() || ++power.writes !== power.at) return whole();
  power.off = true; power.cut = String(path);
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
