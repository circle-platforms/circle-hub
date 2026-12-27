// The manual of a run as folders: beside knowledge/manual.txt, which the tools read, each section stands in a file of its own. Whoever writes a record or a plan, or analyses a run, opens it level by level with the file tools, as
// the tree has it. The one file of a real manual has 7 MB: a client can refuse to read any line of it, and a search in it gives lines without what stands around them.
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

const TOP = '/manual', FOLDER = 'manual', FILE = 'manual.txt', NAME_BYTES = 200, AT_ONCE = 64, UNFINISHED = '.manual-', LEFT_MS = 3_600_000, TRIES = 6, HELD: ReadonlySet<unknown> = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** A name of the tree as a file can have it on every system. What a name cannot hold is written as in an address, so that it reads back. */
function fileName(segment: string): string {
  let name = segment;
  try { name = decodeURIComponent(segment); } catch { /* a name with a bare percent sign is taken as it is */ }
  const coded = (text: string): string => [...Buffer.from(text)].map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`).join('');
  return name.replace(/[\x00-\x1f%/\\:*?"<>|]|^\.+|[. ]+$/g, coded);
}
/** As much of a name as so many bytes hold, no character cut in two. */
function within(name: string, bytes: number): string {
  let size = 0, kept = '';
  for (const one of name) { if ((size += Buffer.byteLength(one)) > bytes) return kept; kept += one; }
  return kept;
}

/**
 * For each section of the manual, by its place in the tree, the path of its file without `.txt`, from the folder on: its text stands in that file, and its subsections in the folder of the same name. `paths` has a section behind the
 * one it belongs to. A name that is too long is cut, and one that another section beside it has, in capitals or not, gets a number behind it. The words of the manual that stand above its first section have the name of the folder.
 */
export function sectionPlaces(paths: Iterable<string>): Map<string, string> {
  const places = new Map<string, string>([[TOP, '']]), taken = new Map<string, Set<string>>([['', new Set([FOLDER, `${FOLDER}.txt`])]]);
  for (const path of paths) {
    const cut = path.lastIndexOf('/'), above = places.get(path.slice(0, cut));
    if (above === undefined || places.has(path)) continue;
    const beside = taken.get(above) ?? new Set<string>(), whole = fileName(path.slice(cut + 1)), key = (name: string): string => name.normalize('NFC').toLowerCase();
    taken.set(above, beside);
    let name = within(whole, NAME_BYTES);
    for (let n = 2; name !== whole && n === 2 || beside.has(key(name)) || beside.has(key(`${name}.txt`)); n++) name = `${within(whole, NAME_BYTES)}~${n}`;
    beside.add(key(name)).add(key(`${name}.txt`));
    places.set(path, above === '' ? name : `${above}/${name}`);
  }
  return places.set(TOP, FOLDER);
}

/** The files of the folder, out of the text of knowledge/manual.txt: the sections that have words of their own, each with its place in the tree as the first line. The line that names the subsections is left out, for the folder shows them. */
export function sectionFiles(manual: string): Array<{ file: string; text: string }> {
  const sections: Array<{ path: string; lines: string[] }> = [], seen = new Set<string>(), inTree = (above: string): boolean => above === TOP || seen.has(above);
  let before = '';
  for (const line of manual.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const path = before === '' && line.startsWith('# /') ? line.slice(2) : null;
    if (path !== null && !seen.has(path) && (path === TOP || inTree(path.slice(0, path.lastIndexOf('/'))))) { seen.add(path); sections.push({ path, lines: [line] }); }
    else if (!(sections.at(-1)?.lines.length === 1 && /^ {2}children \(\d+\): /.test(line))) sections.at(-1)?.lines.push(line);
    before = line;
  }
  const places = sectionPlaces(sections.map((one) => one.path));
  return sections.flatMap(({ path, lines }) => { const text = lines.join('\n').trimEnd(); return lines.slice(1).some((line) => line.trim()) ? [{ file: `${places.get(path)!}.txt`, text: `${text}\n` }] : []; });
}

/**
 * The folder with the manual of a downloaded run, made where it is not there yet: a run of an earlier version has none. It is written beside its place and gets its name when it is whole, so that one that was cut short is
 * never taken for it, and of two that are made at once the first stays. `refs`: how the line above a passage gives its reference. The folder is there to be read with ease: where it cannot be made, as in a directory that takes no new
 * file or beneath a path that is too long, whoever asks gets the one file with the whole manual (isManualFile). Null where the run has no manual.
 */
export async function manualFolder(run: string, refs: (line: string) => string = (line) => line): Promise<string | null> {
  const knowledge = join(run, 'knowledge'), folder = join(knowledge, FOLDER), there = async (): Promise<boolean> => (await lstat(folder).catch(() => null))?.isDirectory() === true;
  // What a call left that was killed at it. Another one can be at work now.
  for (const name of await readdir(knowledge).catch(() => [])) if (name.startsWith(UNFINISHED)) { const left = await lstat(join(knowledge, name)).catch(() => null); if (left && Date.now() - left.mtimeMs > LEFT_MS) await rm(join(knowledge, name), { recursive: true, force: true }).catch(() => undefined); }
  if (await there()) return folder;
  const whole = join(knowledge, FILE), manual = await readFile(whole, 'utf8').catch(() => null), files = manual === null ? [] : sectionFiles(manual);
  if (!files.length) return null;
  const made = await mkdtemp(join(knowledge, UNFINISHED)).catch(() => null);
  if (made === null) return whole;
  try {
    for (const directory of new Set(files.map(({ file }) => dirname(file)))) await mkdir(join(made, directory), { recursive: true, mode: 0o700 });
    for (let at = 0; at < files.length; at += AT_ONCE) await Promise.all(files.slice(at, at + AT_ONCE).map(({ file, text }) => writeFile(join(made, file), text.replace(/^· Ref .*$/gm, refs), { mode: 0o600 })));
    // On Windows a folder cannot get its name while a scanner has one of its new files open, which is over in a moment.
    for (let tries = 1; ; tries++) try { await rename(made, folder); break; } catch (error) { if (tries === TRIES || await there() || !HELD.has((error as NodeJS.ErrnoException).code)) throw error; await pause(100 * tries); }
  } catch {
    const byAnother = await there();
    await rm(made, { recursive: true, force: true }).catch(() => undefined);
    if (!byAnother) return whole;
  }
  return folder;
}
/** Whether what manualFolder gave is the one file with the whole manual. */
export const isManualFile = (manual: string): boolean => /(?:^|[\\/])manual\.txt$/.test(manual);
