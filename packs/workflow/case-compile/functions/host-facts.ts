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
const portsOf = (text: string): number[] => [...new Set(text.split('\n').flatMap((line) => { const hit = /^LISTEN\s+\S+\s+\S+\s+\S*:(\d+)\s/.exec(line); return hit ? [Number(hit[1])] : []; }))].sort((a, b) => a - b);
/** The ports that every host listens on stand once. */
function portLines(reads: readonly HostRead[]): string[] {
  const rows = reads.map(({ host, text }) => ({ host, ports: portsOf(text) })).filter((row) => row.ports.length), common = rows.length > 1 ? rows[0]!.ports.filter((port) => rows.every((row) => row.ports.includes(port))) : [];
  const own = rows.flatMap(({ host, ports }) => { const more = ports.filter((port) => !common.includes(port)); return more.length ? [`${host} ${ranges(more)}`] : []; });
  return rows.length ? [`- Ports in use: ${[...(common.length ? [`${ranges(common)} on ${rows.length > 2 ? 'each of them' : 'both'}`] : []), ...own].join('; ')}.`] : [];
}

/** A read that came back without its end (headOf of device-read.ts). The programs stand last in it. */
const isCut = ({ text }: HostRead): boolean => / is cut$/.test(text.split('\n', 1)[0]!);
/** The names of the programs in the read of a host (HOST_LINE), each a line of one word. */
const programsIn = ({ text }: HostRead): ReadonlySet<string> => new Set(text.split('\n').filter((line) => /^[A-Za-z0-9][\w+]*$/.test(line)));
/**
 * Of the programs that plans of this compile run on a test host (`run`) those that only a part of the hosts has. One that no host has is not told: what the shell does itself, such as cd, is among them and stands in no
 * directory. Which programs there are on a host is in its file.
 */
function programWords(reads: readonly HostRead[], run: readonly string[]): string {
  const cut = reads.filter(isCut).map((read) => read.host), hosts = reads.filter((read) => !isCut(read)).map((read) => ({ host: read.host, programs: programsIn(read) }));
  const apart = run.flatMap((name) => { const having = hosts.filter((one) => one.programs.has(name)).map((one) => one.host); return having.length && having.length < hosts.length ? [`${name} is on ${list(having)} alone`] : []; });
  return `${apart.length ? ` Of the programs that plans of this compile run there, ${list(apart)}.` : ''}${cut.length ? ` The list of ${list(cut)} was cut, so a program can be there that it does not have.` : ''}`;
}

/** What was read of the hosts: `environment` is the system of each with its ports, routes and programs, `run` the programs that plans of this compile run there. */
export interface HostReads { python: readonly HostRead[]; environment: readonly HostRead[]; run?: readonly string[] }
/** Where the rest of the reads stands. */
function fileLine({ python, environment, run = [] }: HostReads): string[] {
  const files = [...(environment.length ? ['host-<host>.txt has the routes of a host and each program without a dot or a dash in its name'] : []), ...(python.length ? [environment.length ? 'python-<host>.txt the Python packages of its operating system' : 'python-<host>.txt has the Python packages of the operating system of a host'] : [])];
  return files.length ? [`- In host-reads${days([...environment, ...python])}, ${list(files)}.${programWords(environment, run)}`] : [];
}
/** The hosts of which only the packages were read: a list of the hosts that have something reads as if the others had it not. Writers may have read those hosts since, so nothing is said of that. */
function unread({ python, environment }: HostReads): string[] {
  const hosts = python.map((read) => read.host).filter((host) => !environment.some((read) => read.host === host));
  return hosts.length && environment.length ? [`- The ports, programs and routes of ${list(hosts)} were not read.`] : [];
}

export const hostFactLines = (reads: HostReads): string[] => [...pythonLines(reads.python), ...portLines(reads.environment), ...fileLine(reads), ...unread(reads)];
