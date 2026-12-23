export const READS_DIRECTORY = 'device-reads';
export const HOST_READS_DIRECTORY = 'host-reads';
export const HOST_ENV_PROBE_LINE = 'uname -sr; which curl nghttp h2load openssl tcpdump; ss -tlnp';
/** The Python packages of a host beside the standard library, each with its version: what a script of a plan may import there. */
export const HOST_PACKAGES_LINE = "find /usr/lib/python3 /usr/local/lib -maxdepth 3 -name '*-info' | awk -F/ '{print $NF}' | sort";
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

export function readFileName(line: string): string {
  return line.replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) + '.txt';
}

export function deviceReadNote(device: string, reads: ReadonlyArray<{ line: string; file: string; lines?: number }>, coming: ReadonlyArray<{ line: string; file: string }> = []): string | undefined {
  if (!reads.length && !coming.length) return undefined;
  const read = reads.map((row) => `"${row.line}" is in ${row.file}${row.lines === undefined ? '' : ` (${row.lines} ${row.lines === 1 ? 'line' : 'lines'})`}`);
  const asked = coming.map((row) => `"${row.line}" will be in ${row.file} after the read`);
  return `For reference: device ${device} output for these read-only commands in this brief, ${[...read, ...asked].join(', ')}${asked.length ? '; a read just sent has no file yet when it did not succeed' : ''}. The device had none of this case's configuration when it was read. The output shows only form and layout. It is not the basis of an expected result value`;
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
): string | undefined {
  if (!reads.length && !coming.length) return undefined;
  const nameOf = (file: string): string => file.split(/[\\/]/).at(-1)!;
  const mine = (file: string): boolean => own !== undefined && new RegExp(`^c?${own}(?!\\d)`).test(nameOf(file));
  const shown = reads.filter((row) => !/^[a-z]?\d/.test(nameOf(row.file)) || mine(row.file)), others = reads.length - shown.length;
  const read = shown.map((row) => `${row.host} in ${row.file}${row.lines === undefined ? '' : ` (${row.lines} ${row.lines === 1 ? 'line' : 'lines'})`}`);
  const asked = coming.map((row) => `${row.host} will be in ${row.file} after the read`);
  return `For reference: read-only snapshots of the test hosts (env-<host>: tools and listening ports; python-<host>: Python packages), ${[...read, ...asked].join(', ') || 'none of the environment yet'}${others ? `; ${others} more in the same directory were read by the writers of other cases, named by case number and host` : ''}${asked.length ? '; a read just sent has no file yet when it did not succeed' : ''}`;
}
