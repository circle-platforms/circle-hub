import { dirname, relative, resolve } from 'node:path';
import { commandTokens } from './generated/skills/command-tools/command-check/grammar.ts';

export const READS_DIRECTORY = 'device-reads';
export const HOST_READS_DIRECTORY = 'host-reads';
/** What the program reads of the hosts of a plan for every writer: the system, the tools a case may use, the listening ports, these last and without the padding of ss (1,965 characters instead of 7,993). */
export const HOST_ENV_PROBE_LINE = 'uname -sr; which curl nghttp h2load openssl tcpdump python3; ss -tlnp | tr -s " "';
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

/**
 * Where the files of a note lie: the directory once, as an absolute path, and each file by its name in it. The files are given relative to the
 * working directory; written like that they were looked for in the directory of the run.
 */
function placeOf(files: readonly string[]): { directory: string; name: (file: string) => string } {
  const directories = [...new Set(files.map((file) => dirname(resolve(file))))], directory = directories.length === 1 ? directories[0]! : resolve('.');
  return { directory, name: (file) => relative(directory, resolve(file)) };
}

export function deviceReadNote(device: string, reads: ReadonlyArray<{ line: string; file: string; lines?: number }>, coming: ReadonlyArray<{ line: string; file: string }> = [], missed: readonly string[] = []): string | undefined {
  if (!reads.length && !coming.length) return missed.length ? `For reference: device ${device} was asked for read-only commands of this brief and gave no output: ${notRead(missed)}` : undefined;
  const place = placeOf([...reads, ...coming].map((row) => row.file));
  const read = reads.map((row) => `"${row.line}" is in ${place.name(row.file)}${row.lines === undefined ? '' : ` (${row.lines} ${row.lines === 1 ? 'line' : 'lines'})`}`);
  const asked = coming.map((row) => `"${row.line}" will be in ${place.name(row.file)} after the read`);
  return `For reference: device ${device} output for these read-only commands in this brief, in the directory ${place.directory}: ${[...read, ...asked].join(', ')}${asked.length ? '; a read just sent has no file yet when it did not succeed' : ''}. The device had none of this case's configuration when it was read. The output shows only form and layout. It is not the basis of an expected result value${missed.length ? `. Not read: ${notRead(missed)}` : ''}`;
}

/**
 * The read-only snapshots of the test hosts. What every writer can use is the environment and the packages of each host and a read whose name
 * carries no case number; a compile keeps a hundred reads that other writers made for their own cases, and those are counted, not listed:
 * naming them all took 8,000 characters of every task file.
 */
export function hostReadNote(
  reads: ReadonlyArray<{ host: string; file: string; lines?: number }>,
  coming: ReadonlyArray<{ host: string; file: string }> = [],
  own?: string,
  missed: readonly string[] = [],
): string | undefined {
  if (!reads.length && !coming.length) return missed.length ? `For reference: the test hosts could not be read, so their tools, ports and Python packages are not known: ${notRead(missed)}` : undefined;
  const nameOf = (file: string): string => file.split(/[\\/]/).at(-1)!;
  const mine = (file: string): boolean => own !== undefined && new RegExp(`^c?${own}(?!\\d)`).test(nameOf(file));
  const shown = reads.filter((row) => !/^[a-z]?\d/.test(nameOf(row.file)) || mine(row.file)), others = reads.length - shown.length;
  const place = placeOf([...reads, ...coming].map((row) => row.file));
  const read = shown.map((row) => `${row.host} in ${place.name(row.file)}${row.lines === undefined ? '' : ` (${row.lines} ${row.lines === 1 ? 'line' : 'lines'})`}`);
  const asked = coming.map((row) => `${row.host} will be in ${place.name(row.file)} after the read`);
  return `For reference: read-only snapshots of the test hosts (env-<host>: tools and listening ports; python-<host>: the version of python3 and its packages), in the directory ${place.directory}: ${[...read, ...asked].join(', ') || 'none of the environment yet'}${others ? `; ${others} more in the same directory were read by the writers of other cases, named by case number and host` : ''}${asked.length ? '; a read just sent has no file yet when it did not succeed' : ''}${missed.length ? `; not read: ${notRead(missed)}` : ''}`;
}
