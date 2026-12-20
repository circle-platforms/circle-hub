// The device syntax rejections a row's sessions hold, as download-returns lists them (syntax_rejected of index.json).
// A caret under a line stands for a command the device's CLI refused (syntaxRejections of the failure-attribution skill). A host's shell can print the
// same shape: a Python traceback names the source line and puts a caret under it, and the line was listed as a command the device refused (three
// recorded, the last one in the rehearsal of 2026-12-20). The kind of a session is registered by the run, not read from its lines: the frozen profile
// lists the host shells of the test environment (profile.hosts, each with the device it runs on), and the executor names the session of a host after that
// device ('server1.txt' for the device server1, 'HostB.txt' for hostb). A session of a registered host is not read for device rejections. A session
// no host is registered for is read as before, so a profile that cannot be read changes nothing.
import { syntaxRejections, type SyntaxRejection } from './delivery.ts';
import { isRecord } from './text.ts';

/** The names, in lower case, of the devices the profile gives a host shell: none when the profile cannot be read. */
export function hostDevices(profile: Uint8Array): ReadonlySet<string> {
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(profile));
    const hosts = isRecord(value) && Array.isArray(value.hosts) ? value.hosts : [];
    return new Set(hosts.flatMap((row) => (isRecord(row) && typeof row.device === 'string' && row.device !== '' ? [row.device.toLowerCase()] : [])));
  } catch { return new Set(); }
}

/** Whether a session file (its name as the Hub keeps it, with the .txt) is the shell of a registered host. */
export const isHostSession = (name: string, hosts: ReadonlySet<string>): boolean => hosts.has(name.replace(/\.txt$/, '').toLowerCase());

/** The commands the device refused with a caret, each with the session it is in; the sessions of hosts are left out. */
export function sessionRejections(sessions: ReadonlyArray<{ name: string; text: string }>, hosts: ReadonlySet<string>): Array<SyntaxRejection & { session: string }> {
  return sessions.flatMap(({ name, text }) => (isHostSession(name, hosts) ? [] : syntaxRejections(text).map((rejection) => ({ session: name, ...rejection }))));
}

/** A known session rejection, or no rejection when all the named sessions were read. With an incomplete set the old evidence check remains. */
export function sessionSyntaxRejected(sessions: ReadonlyArray<{ name: string; text: string | null }>, hosts: ReadonlySet<string>): boolean | undefined {
  const read = sessions.filter((one): one is { name: string; text: string } => one.text !== null);
  if (sessionRejections(read, hosts).length) return true;
  return read.length > 0 && read.length === sessions.length ? false : undefined;
}

/** The same classification recorded in download-returns' row. A missing session file or a preexisting row without the field keeps the old evidence check. */
export function recordedSessionSyntaxRejected(row: Record<string, unknown>, textsRead: number): boolean | undefined {
  if (!Array.isArray(row.syntax_rejected)) return undefined;
  if (row.syntax_rejected.length) return true;
  if (!isRecord(row.sessions)) return undefined;
  const sessions = Object.values(row.sessions);
  if (!sessions.length || sessions.some((file) => typeof file !== 'string' || !file)) return undefined;
  const log = typeof row.log === 'string' && !!row.log ? 1 : 0;
  return textsRead === sessions.length + log ? false : undefined;
}
