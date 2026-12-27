// What the reads of the test hosts say to the writer of a plan, in a few lines. A task named the files of the reads alone: 0 of 75 writers of one round opened the one that lists the
// Python packages, and 31 wrote the frames of a protocol by hand on hosts that have a library for it.
export interface HostRead { host: string; text: string }

const list = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
/** When a host was read, by the day: the note of a read bears the time in its first line. */
const dayOf = (text: string): string | null => /\d{4}-\d\d-\d\d(?=T\d\d:)/.exec(text.split('\n', 1)[0]!)?.[0] ?? null;
const days = (reads: readonly HostRead[]): string => { const all = [...new Set(reads.flatMap(({ text }) => dayOf(text) ?? []))].sort(); return all.length ? ` (read ${all.length > 1 ? `${all[0]} to ${all.at(-1)}` : all[0]})` : ''; };

export interface HostPython { host: string; version: string; packages: string[]; folder: string | null }
/** The python3 of a host and the packages that were put there for it: those under /usr/local, as those of the operating system lie elsewhere. */
export function pythonOf({ host, text }: HostRead): HostPython | null {
  const version = /\/bin\/python3 -> \S*?python(\d+\.\d+)/.exec(text)?.[1];
  if (version === undefined) return null;
  const own = text.split('\n').flatMap((line) => { const hit = /^(\/usr\/local\/lib\/python([\d.]+)\/[^:]*):\s*(.*)$/.exec(line); return hit && hit[2] === version ? [{ folder: hit[1]!, names: hit[3]!.split(/\s+/).filter(Boolean) }] : []; });
  return { host, version, packages: [...new Set(own.flatMap((one) => one.names))].sort((a, b) => a.localeCompare(b, 'en')), folder: own[0]?.folder ?? null };
}
/** h2-4.1.0 as "h2 4.1.0". */
export const named = (one: string): string => one.replace(/-(?=\d[^-]*$)/, ' ');

/** What all hosts have stands once, and behind it what a host has beside that or lacks of it. */
function pythonLines(reads: readonly HostRead[]): string[] {
  const hosts = reads.flatMap((read) => pythonOf(read) ?? []);
  if (!hosts.length) return [];
  const common = hosts[0]!.packages.filter((one) => hosts.every((host) => host.packages.includes(one))), versions = [...new Set(hosts.map((host) => host.version))];
  const python = versions.length === 1 ? `Python ${versions[0]} is on ${list(hosts.map((host) => host.host))}` : versions.map((version) => `Python ${version} is on ${list(hosts.filter((host) => host.version === version).map((host) => host.host))}`).join(', ');
  const own = hosts.flatMap((host) => { const more = host.packages.filter((one) => !common.includes(one)); return more.length ? [`${host.host} also has ${list(more.map(named))}`] : []; });
  return [`- ${python}${common.length ? `, ${hosts.length > 1 ? 'each ' : ''}with the packages ${list(common.map(named))} in ${hosts[0]!.folder}` : ''}${own.length ? `. ${own.join('. ')}` : ''}.`];
}

const ranges = (ports: readonly number[]): string => {
  const out: Array<[number, number]> = [];
  for (const port of ports) if (out.length && out.at(-1)![1] === port - 1) out.at(-1)![1] = port; else out.push([port, port]);
  return out.map(([from, to]) => (from === to ? String(from) : to === from + 1 ? `${from}, ${to}` : `${from}-${to}`)).join(', ');
};
/** The ports in use of one protocol, which ss names first in each line where it was asked for both. A read of a pack before 3.55.0 has TCP alone, and no such column: null for UDP. */
function portsOf(text: string, protocol: 'tcp' | 'udp'): number[] | null {
  const lines = text.split('\n'), both = lines.some((line) => /^(?:Netid|tcp|udp)\s/.test(line));
  if (!both && protocol === 'udp') return null;
  return [...new Set(lines.flatMap((line) => { const hit = /^(?:(tcp|udp)\s+)?(?:LISTEN|UNCONN)\s+\S+\s+\S+\s+\S*:(\d+)\s/.exec(line); return hit && (hit[1] ?? 'tcp') === protocol ? [Number(hit[2])] : []; }))].sort((a, b) => a - b);
}
/** The ports that all these hosts listen on stand once. The hosts are named unless they are those of the line on Python above: said of "each of them", the ports of three hosts were those of five more that nobody had read. */
function portLines(reads: HostReads): string[] {
  const all = [...reads.environment, ...reads.before ?? []], without = all.filter(({ text }) => portsOf(text, 'udp') === null).map(({ host }) => host);
  const udp = portsIn('udp', reads);
  // A plan that wants a UDP port goes by this line: that none is in use is a fact, and that nobody looked is another.
  return [...portsIn('tcp', reads), ...(udp.length || without.length === all.length ? udp : [`- UDP ports in use: none${without.length ? ` on ${list(all.map(({ host }) => host).filter((host) => !without.includes(host)))}` : ''}${days(all)}.`]), ...(without.length && all.some(({ text }) => portsOf(text, 'tcp')!.length) ? [`- The UDP ports of ${list(without)} were not read.`] : [])];
}
function portsIn(protocol: 'tcp' | 'udp', { python, environment, before = [] }: HostReads): string[] {
  const reads = [...environment, ...before], rows = reads.map(({ host, text }) => ({ host, ports: portsOf(text, protocol) ?? [] })).filter((row) => row.ports.length), hosts = rows.map((row) => row.host);
  const above = python.flatMap((read) => pythonOf(read)?.host ?? []), same = above.length === hosts.length && above.every((host) => hosts.includes(host));
  const common = rows.length > 1 ? rows[0]!.ports.filter((port) => rows.every((row) => row.ports.includes(port))) : [];
  const own = rows.flatMap(({ host, ports }) => { const more = ports.filter((port) => !common.includes(port)); return more.length ? [`${host} ${common.length ? 'also ' : ''}${ranges(more)}`] : []; });
  return rows.length ? [`- ${protocol.toUpperCase()} ports in use: ${[...(common.length ? [`${ranges(common)} on ${same ? (hosts.length > 2 ? 'each of them' : 'both') : list(hosts)}`] : []), ...own].join('; ')}${days(reads)}.`] : [];
}

/** A read that came back without its end (headOf of device-read.ts). The programs stand last in it. */
const isCut = ({ text }: HostRead): boolean => / is cut$/.test(text.split('\n', 1)[0]!);
/** The names of the programs in the read of a host (HOST_LINE), each a line of one word. */
const programsIn = ({ text }: HostRead): ReadonlySet<string> => new Set(text.split('\n').filter((line) => /^[A-Za-z0-9][\w+]*$/.test(line)));
interface HostPrograms { host: string; programs: ReadonlySet<string> }
/** On which of these hosts the programs are, once for the hosts that have the same. */
function whereOn(names: readonly string[], hosts: readonly HostPrograms[]): string {
  const sets = new Map<string, string[]>();
  for (const name of names) { const on = list(hosts.filter((one) => one.programs.has(name)).map((one) => one.host)); if (on) sets.set(on, [...(sets.get(on) ?? []), name]); }
  return [...sets].map(([on, these]) => `${list(these)} ${these.length > 1 ? 'are' : 'is'} on ${on}`).join('; ');
}
/**
 * Of the programs that plans of this compile run on a test host (`run`) those that some of the hosts read lack. One that no host has is not told: what the shell does itself, such as cd, is among them and stands in no directory.
 * Which programs there are on a host is in its file.
 */
function programWords(reads: readonly HostRead[], run: readonly string[]): string {
  const cut = reads.filter(isCut).map((read) => read.host), hosts = reads.filter((read) => !isCut(read)).map((read) => ({ host: read.host, programs: programsIn(read) })), apart = whereOn(run.filter((name) => !hosts.every((one) => one.programs.has(name))), hosts);
  return `${apart ? ` Some hosts lack a program that plans of this compile run: ${apart}.` : ''}${cut.length ? ` The list of ${list(cut)} was cut, so a program can be there that it does not have.` : ''}`;
}

/**
 * What was read of the hosts: `environment` is the system of each with its ports, routes and programs, and `run` the programs that plans of this compile run there. `before`: of a host that this pack has not read yet, the read
 * of a pack before 3.43, which has its ports and which of six tools it has. The first of the new reads took nearly three minutes, and none is made while a batch is out: the tasks written until then would name neither.
 */
export interface HostReads { python: readonly HostRead[]; environment: readonly HostRead[]; before?: readonly HostRead[]; run?: readonly string[] }
/** The tools that a pack before 3.43 found, each a line with its path. That of python3 is told with the packages. */
function toolLines(before: readonly HostRead[]): string[] {
  const hosts = before.map(({ host, text }) => ({ host, programs: new Set(text.split('\n').flatMap((line) => /^\/\S*\/([\w.-]+)$/.exec(line.trim())?.[1] ?? []).filter((tool) => tool !== 'python3')) })), found = whereOn([...new Set(hosts.flatMap((one) => [...one.programs]))], hosts);
  return found ? [`- ${found}.`] : [];
}
/** Where the rest of the reads stands. */
function fileLine({ python, environment, run = [] }: HostReads): string[] {
  const files = [...(environment.length ? ['host-<host>.txt has the routes of a host and each program without a dot or a dash in its name'] : []), ...(python.length ? [environment.length ? 'python-<host>.txt the Python packages of its operating system' : 'python-<host>.txt has the Python packages of the operating system of a host'] : [])];
  return files.length ? [`- In host-reads${days([...environment, ...python])}, ${list(files)}.${programWords(environment, run)}`] : [];
}
/** The hosts of which only the packages, or beside them the ports, were read: a list of the hosts that have something reads as if the others had it not. Writers may have read those hosts since, so nothing is said of that. */
function unread({ python, environment, before = [] }: HostReads): string[] {
  const among = (reads: readonly HostRead[], host: string): boolean => reads.some((read) => read.host === host);
  const rest = environment.length || before.length ? python.map((read) => read.host).filter((host) => !among(environment, host)) : [];
  const said = (what: string, hosts: readonly string[]): string[] => (hosts.length ? [`- The ${what} of ${list(hosts)} were not read.`] : []);
  return [...said('ports, programs and routes', rest.filter((host) => !among(before, host))), ...said('routes and the other programs', rest.filter((host) => among(before, host)))];
}

export const hostFactLines = (reads: HostReads): string[] => [...pythonLines(reads.python), ...toolLines(reads.before ?? []), ...portLines(reads), ...fileLine(reads), ...unread(reads)];
