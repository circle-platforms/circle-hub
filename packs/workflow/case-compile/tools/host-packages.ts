// What the reads at the start of a compile say of the Python of its test hosts, for the self-check of the scripts of a plan: which packages each has, and which names these have.
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { HOST_READS_DIRECTORY, readFileName } from '../functions/device-read-lines.ts';
import { sha256 } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { named, pythonOf } from '../functions/host-facts.ts';
import { ANSWER_PARTS, answerFiles, partFile, readPackage, type HostPackage, type PythonHost } from '../functions/package-names.ts';

/** The hosts whose packages were read, by name. `digest` stands for all that was read. */
export interface PythonHosts { digest: string; hosts: Map<string, PythonHost> }

/** Null where no host was read. A later scope of a compile keeps its reads in a folder of its own, above its run. */
export async function pythonHosts(root: string, run: string): Promise<PythonHosts | null> {
  const files = new Map<string, string>();
  for (let folder = dirname(run); ; folder = dirname(folder)) {
    const at = join(folder, HOST_READS_DIRECTORY);
    for (const name of await readdir(at).catch(() => [] as string[])) if (/^(?:python|names)-.+\.txt$/.test(name) && !files.has(name)) { const text = await readFile(join(at, name), 'utf8').catch(() => null); if (text !== null) files.set(name, text); }
    if (relative(root, folder) === '' || relative(root, folder).startsWith('..')) break;
  }
  /** An answer with those that go on with it. */
  const partsOf = (name: string): string[] => { const parts: string[] = []; for (let part = 1, text = files.get(readFileName(name)); text !== undefined && part <= ANSWER_PARTS; text = files.get(readFileName(partFile(name, ++part)))) parts.push(text); return parts; };
  const packages = new Map<string, HostPackage | null>(), hosts = new Map<string, PythonHost>();
  for (const [name, text] of files) {
    const host = /^python-(.+)\.txt$/.exec(name)?.[1], python = host === undefined ? null : pythonOf({ host, text });
    // One in /usr/local/bin is found before that of the system and may have other packages.
    if (!python || text.includes('/usr/local/bin/python3')) continue;
    for (const one of python.packages) if (!packages.has(one)) {
      const { structure, values } = answerFiles(one), [first, second] = [structure, values].map((name) => partsOf(name)) as [string[], string[]], names = !first.length || !second.length ? null : readPackage(first, second), [title, version = ''] = named(one).split(' ');
      packages.set(one, names && { name: title!, version, names });
    }
    const [major, minor] = python.version.split('.').map(Number), read = python.packages.flatMap((one) => packages.get(one) ?? []);
    hosts.set(python.host, { version: [major!, minor!], packages: read, all: read.length === python.packages.length });
  }
  return hosts.size ? { digest: sha256(JSON.stringify([...files].sort(([a], [b]) => (a < b ? -1 : 1)))), hosts } : null;
}
