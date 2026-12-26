import { dirname, relative, resolve } from 'node:path';
import { commandTokens } from './generated/skills/command-tools/command-check/grammar.ts';

export const READS_DIRECTORY = 'device-reads';
export const HOST_READS_DIRECTORY = 'host-reads';
/**
 * What the program reads of every test host for all writers: the system, the listening ports, without the padding of ss (1,965 characters instead of 7,993), the routes, and the names of its programs, each once. On most hosts
 * /bin and /sbin are links into /usr; on one of eight they are folders of their own, with ss and the like in them. Until 3.42 six names were asked for, two of them of one protocol, and a compile of another protocol was told
 * nothing of its own tools. The texts of a compile give no names instead: those of the authors of two mind maps named no program. Names with a dot or a dash, half of them and mostly of versions and tool chains, are left out,
 * because the Hub gives the first 16,000 characters of an answer.
 */
export const HOST_LINE = 'uname -sr; ss -tlnp | tr -s " " ; ip route; ip -6 route; ls /usr/local/bin /usr/local/sbin /usr/bin /usr/sbin /bin /sbin | grep -v -E "[.-]" | sort -u';
/**
 * The Python of a host: what python3 is, and the packages beside the standard library that a script of a plan may import, one line of names with their
 * versions for each folder (77 packages in 1,336 characters on one host, where their paths take 4,388). Python can change a host and is not run: the link of
 * python3 names its version. The Hub takes no backslash inside quotes and wants a blank behind a closing quote, and an executor may stop at 400 characters.
 */
export const HOST_PACKAGES_LINE = [
  'find /usr/bin /usr/local/bin -name python3 -ls; find /usr/lib /usr/lib64 /usr/local/lib -maxdepth 3 -path "*/python3*" -name "*-info" | sort |',
  `awk -F/ '{n=$NF;d=substr($0,1,length($0)-length(n)-1);sub(/.[a-z]+-info$/,"",n);if(d!=p){if(p)print "";p=d;printf p":"}printf " "n}END{print ""}'`,
].join(' ');
export const READ_LINES_PER_CASE = 6;
const PLAIN_LINE = /^[A-Za-z][A-Za-z0-9_.:/-]*(?: [A-Za-z0-9_.:/-]+)*$/;

const ONLY_OPTIONAL = /^(?: \[[^\[\]]*\])+$/;

/**
 * The commands of a brief that the booked device is asked for: a node block of the command tree (a `# <path>` line, then its
 * syntax rows, the format of knowledge/commands.txt) under one of `prefixes` whose line takes no parameter or only optional ones.
 * The caller hands over the prefixes the product declares read-only (`command_policy.read_only` of run.json); no sentence
 * of the brief says which commands are read-only. A prefix that is not a path (an empty string would match every header) is dropped.
 */
export function readableLines(brief: string, prefixes: readonly string[], limit = READ_LINES_PER_CASE): string[] {
  const allowed = prefixes.filter((prefix) => prefix.startsWith('/')), rows = brief.split('\n'), found: string[] = [];
  for (let at = 0; at < rows.length && found.length < limit; at++) {
    const header = /^# (\/\S+)$/.exec(rows[at]!);
    if (!header || !allowed.some((prefix) => header[1] === prefix || header[1]!.startsWith(prefix + '/'))) continue;
    let line: string;
    try { line = header[1]!.split('/').slice(2).map((word) => decodeURIComponent(word)).join(' '); } catch { continue; }
    if (!PLAIN_LINE.test(line) || found.includes(line)) continue;
    for (let next = at + 1; next < rows.length && rows[next] !== '' && !rows[next]!.startsWith('#'); next++) {
      const row = rows[next]!;
      if (row === line || (row.startsWith(line + ' ') && ONLY_OPTIONAL.test(row.slice(line.length)))) { found.push(line); break; }
    }
  }
  return found;
}

/**
 * What keeps the Hub from reading a line as words: null for a line it takes, by the function it takes a line with (hub/dispatch/read-line.ts). Its own refusal lists the ways a line
 * can fail and not a backslash inside quotes, to which one writer lost 4 of 23 reads, the same line twice.
 */
export function wordsProblem(line: string): string | null {
  if (commandTokens(line) !== null) return null;
  const at = (index: number): string => `character ${index + 1}, in ${JSON.stringify(line.slice(Math.max(0, index - 12), index + 8))},`;
  for (let i = 0; i < line.length;) {
    if (line[i] === ' ') { i++; continue; }
    const quote = line[i] === '"' || line[i] === "'" ? line[i]! : null, from = i;
    if (quote === null) { while (i < line.length && line[i] !== ' ') i++; continue; }
    for (i++; i < line.length && line[i] !== quote; i++) {
      if (line[i] !== '\\') continue;
      if (line[i + 1] !== quote && line[i + 1] !== '\\') return `${at(i)} is a backslash inside quotes, where the Hub takes one only before ${quote} or another backslash. grep -E "a|b" needs none, and neither does [.] for a plain dot`;
      i++;
    }
    if (i >= line.length) return `${at(from)} opens a quote that is not closed. To the Hub a quote opens at the start of a word only: -d " " is read as it is meant, and -d" " is not`;
    if (++i < line.length && line[i] !== ' ') return `${at(i)} stands right behind a closing quote, where the Hub wants a blank`;
  }
  return `the Hub takes at most 2000 characters and 320 words, and this line has ${line.length} characters and ${line.trim().split(/ +/).length} words`;
}

export function readFileName(line: string): string {
  return line.replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) + '.txt';
}

/** Where a read that brought no output leaves the reason, in the words of the Hub: they are for the people who run the bed. A writer that reads a host itself is told it in English (device-read.ts), and the note of the reads made for all writers names the lines alone. */
export const whyFile = (file: string): string => `${file}.why`;
const notRead = (missed: readonly string[]): string => [...new Set(missed)].join(', ');
/** How much a read brought, so that one that printed nothing is seen without opening its file. */
const sizeWords = (lines: number | undefined): string => (lines === undefined ? '' : lines === 0 ? ' (nothing was printed)' : ` (${lines} ${lines === 1 ? 'line' : 'lines'})`);
/** Said of what is not here while a batch of the compile is out (`held`): the Hub refuses every read of the test environment then, and the pipeline asks again when the batch is back. */
const OUT = 'while a batch of this compile is out for its test execution';

/** Where the files of a note lie, from the working directory on: the directory once, and each file by its name in it. */
function placeOf(files: readonly string[]): { directory: string; name: (file: string) => string } {
  const directories = [...new Set(files.map((file) => dirname(resolve(file))))], directory = directories.length === 1 ? directories[0]! : resolve('.');
  return { directory: relative(resolve('.'), directory) || '.', name: (file) => relative(directory, resolve(file)) };
}

export function deviceReadNote(device: string, reads: ReadonlyArray<{ line: string; file: string; lines?: number }>, coming: ReadonlyArray<{ line: string; file: string }> = [], missed: readonly string[] = [], held: readonly string[] = []): string | undefined {
  if (!reads.length && !coming.length) return [...(missed.length ? [`Not read on the device ${device}: ${notRead(missed)}`] : []), ...(held.length ? [`Not read yet on the device ${device}, ${OUT}: ${notRead(held)}`] : [])].join('. ') || undefined;
  const place = placeOf([...reads, ...coming].map((row) => row.file));
  const read = reads.map((row) => `"${row.line}" is in ${place.name(row.file)}${sizeWords(row.lines)}`);
  const asked = coming.map((row) => `"${row.line}" will be in ${place.name(row.file)} after the read`);
  return `What the device ${device} printed without the configuration of any case is in ${place.directory}: ${[...read, ...asked].join(', ')}${asked.length ? '; a read just sent has no file yet when it did not succeed' : ''}${missed.length ? `. Not read: ${notRead(missed)}` : ''}${held.length ? `. Not read yet, ${OUT}: ${notRead(held)}` : ''}`;
}

/**
 * The reads of the test hosts. What the reads of the environment and of the packages say stands in the task itself (host-facts.ts). A compile keeps a hundred reads that writers made
 * for their own cases: those of this case are named, the others counted.
 */
export function hostReadNote(
  reads: ReadonlyArray<{ host: string; file: string; lines?: number }>,
  coming: ReadonlyArray<{ host: string; file: string }> = [],
  own?: string,
  missed: readonly string[] = [],
  held: readonly string[] = [],
): string | undefined {
  const unknown = 'so their programs, ports, routes and Python packages are not known';
  if (!reads.length && !coming.length) return [...(missed.length ? [`The test hosts could not be read, ${unknown}: ${notRead(missed)}`] : []), ...(held.length ? [`The test hosts are not read yet, ${OUT}, ${unknown}: ${notRead(held)}`] : [])].join('. ') || undefined;
  const nameOf = (file: string): string => file.split(/[\\/]/).at(-1)!;
  const mine = (file: string): boolean => own !== undefined && new RegExp(`^c?${own}(?!\\d)`).test(nameOf(file));
  const shown = reads.filter((row) => mine(row.file)), others = reads.filter((row) => !shown.includes(row) && !/^(?:env|host|python|names)-/.test(nameOf(row.file))).length;
  const place = placeOf([...reads, ...coming].map((row) => row.file));
  const parts = [
    ...(shown.length ? [`writers of this case read ${shown.map((row) => `${place.name(row.file)}${sizeWords(row.lines)}`).join(', ')}`] : []),
    ...(others ? [`${others} more stand there, their names beginning with the number of the case they were made for`] : []),
    ...(coming.length ? [`${coming.map((row) => place.name(row.file)).join(', ')} ${coming.length === 1 ? 'is' : 'are'} being read and may not be there yet`] : []),
    ...(missed.length ? [`not read: ${notRead(missed)}`] : []),
    ...(held.length ? [`not read yet, ${OUT}: ${notRead(held)}`] : []),
  ];
  return parts.length ? `Reads of the test hosts are in ${place.directory}: ${parts.join('; ')}` : undefined;
}
