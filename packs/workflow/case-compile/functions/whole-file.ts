import { existsSync } from 'node:fs';
import { rename, rm, writeFile } from 'node:fs/promises';

/**
 * Puts new bytes in the place of a file. Whoever reads the file, also after this was stopped in the middle or the disk ran full, finds what it held before or all of
 * the new bytes. On 2026-12-23 a review stopped the tools of this pack at each of their writes in turn: half a plan written over a finished one kept every later
 * start of the compile from going on.
 */
export async function replaceFile(path: string, bytes: string | Uint8Array): Promise<void> {
  const staged = `${path}.${process.pid}.tmp`;
  // What a stopped call of this number left goes first: the staged file is always one that is made here.
  await rm(staged, { force: true });
  try {
    await writeFile(staged, bytes, { flag: 'wx', mode: 0o600 });
    await rename(staged, path);
  } catch (error) { await rm(staged, { force: true }); throw error; }
}

/** The same for a file that must not be there yet: one that is there is kept, and the call fails. */
export async function createFile(path: string, bytes: string | Uint8Array): Promise<void> {
  if (existsSync(path)) throw Object.assign(new Error(`${path} is there already`), { code: 'EEXIST' });
  await replaceFile(path, bytes);
}
