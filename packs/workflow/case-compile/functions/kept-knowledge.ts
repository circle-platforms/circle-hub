import { readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/**
 * Keeps what was made of the folder `knowledge/` of a run directory for as long as its files stay as they are. A renewal checks every plan that is taken along, and each check read and parsed the same
 * 32 MB command tree twice: two seconds a plan, five minutes for 143 plans, half of the time the command has (2026-12-25). One folder is kept, the last one. What is handed out is shared: nobody changes it.
 */
export function keptWhileUnchanged<T>(): (directory: string, about: string, make: () => Promise<T>) => Promise<T> {
  let last: { mark: string; made: Promise<T> } | null = null;
  return async (directory, about, make) => {
    const mark = await markOf(directory, about);
    if (last !== null && last.mark === mark) return last.made;
    const made = make(), own = { mark, made };
    last = own;
    made.catch(() => { if (last === own) last = null; });
    return made;
  };
}

async function markOf(directory: string, about: string): Promise<string> {
  const folder = join(resolve(directory), 'knowledge');
  const names = (await readdir(folder).catch(() => [] as string[])).sort();
  const files = await Promise.all(names.map(async (name) => {
    const at = await stat(join(folder, name), { bigint: true }).catch(() => null);
    return at === null ? name : [name, at.dev, at.ino, at.size, at.mtimeNs, at.ctimeNs].join(' ');
  }));
  return JSON.stringify([folder, about, files]);
}
