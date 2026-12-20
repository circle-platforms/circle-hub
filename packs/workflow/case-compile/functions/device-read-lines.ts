export const READS_DIRECTORY = 'device-reads';
export const HOST_READS_DIRECTORY = 'host-reads';
export const HOST_ENV_PROBE_LINE = 'uname -sr; which curl nghttp h2load openssl tcpdump; ss -tlnp';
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

export function hostReadNote(
  reads: ReadonlyArray<{ host: string; file: string; lines?: number }>,
  coming: ReadonlyArray<{ host: string; file: string }> = [],
): string | undefined {
  if (!reads.length && !coming.length) return undefined;
  const read = reads.map((row) => `${row.host} 在 ${row.file}${row.lines === undefined ? '' : `（${row.lines} 行）`}`);
  const asked = coming.map((row) => `${row.host} 读到后在 ${row.file}`);
  return `供参考：Linux 主机只读环境快照，${[...read, ...asked].join('，')}${asked.length ? '；刚发出读取的，稍后没有这个文件就是没读成' : ''}。可用 read_file 查看主机工具、端口与服务现状`;
}
