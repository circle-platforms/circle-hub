export const READS_DIRECTORY = 'device-reads';
export const READ_LINES_PER_CASE = 6;
const PLAIN_LINE = /^[A-Za-z][A-Za-z0-9_.:/-]*(?: [A-Za-z0-9_.:/-]+)*$/;

const ONLY_OPTIONAL = /^(?: \[[^\[\]]*\])+$/;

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
  return `For reference: device ${device} output for these read-only commands in this brief, ${[...read, ...asked].join(', ')}${asked.length ? '; a read just sent has no file yet when it did not succeed' : ''}. The device had none of this case's configuration when it was read. The output shows only form and layout. It is not the basis of an expectation`;
}
