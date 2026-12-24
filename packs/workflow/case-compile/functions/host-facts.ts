// What the reads of the test hosts say to the writer of a plan, in a few lines. A task named the files of the reads alone: 0 of 75 writers of one round opened the one that lists the
// Python packages, and 31 wrote the frames of a protocol by hand on hosts that have a library for it.
export interface HostRead { host: string; text: string }

const LISTED = 6;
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
  return [`- ${python}${common.length ? `, ${hosts.length > 1 ? 'each ' : ''}with the packages ${list(common.map(named))} in ${hosts[0]!.folder}` : ''}${own.length ? `. ${own.join('. ')}` : ''}. The packages of the operating system are in host-reads/python-<host>.txt${days(reads)}.`];
}

const ranges = (ports: readonly number[]): string => {
  const out: Array<[number, number]> = [];
  for (const port of ports) if (out.length && out.at(-1)![1] === port - 1) out.at(-1)![1] = port; else out.push([port, port]);
  return out.map(([from, to]) => (from === to ? String(from) : to === from + 1 ? `${from}, ${to}` : `${from}-${to}`)).join(', ');
};
function environmentLines(reads: readonly HostRead[]): string[] {
  const rows = reads.map(({ host, text }) => ({ host,
    tools: text.split('\n').flatMap((line) => /^\/\S*\/([\w.-]+)$/.exec(line.trim())?.[1] ?? []).filter((tool) => tool !== 'python3'),
    ports: [...new Set(text.split('\n').flatMap((line) => { const hit = /^LISTEN\s+\S+\s+\S+\s+\S*:(\d+)\s/.exec(line); return hit ? [Number(hit[1])] : []; }))].sort((a, b) => a - b) }));
  const sets = new Map<string, string[]>();
  for (const row of rows) if (row.tools.length) { const tools = list(row.tools); sets.set(tools, [...(sets.get(tools) ?? []), row.host]); }
  const taken = rows.filter((row) => row.ports.length);
  return [...[...sets].map(([tools, hosts]) => `- ${tools} ${tools.includes(' and ') ? 'are' : 'is'} on ${hosts.length > LISTED ? `${hosts.length} hosts` : list(hosts)}.`),
    ...(taken.length ? [`- Ports in use: ${taken.map((row) => `${row.host} ${ranges(row.ports)}`).join('; ')}${days(reads)}.`] : [])];
}

/** The hosts of which only the packages were read: a list of the hosts that have a tool reads as if the others had it not. Writers may have read those hosts since, so nothing is said of that. */
function unread(reads: { python: readonly HostRead[]; environment: readonly HostRead[] }): string[] {
  const hosts = reads.python.map((read) => read.host).filter((host) => !reads.environment.some((read) => read.host === host));
  return hosts.length && reads.environment.length ? [`- Of ${list(hosts)} this list has neither the tools nor the ports.`] : [];
}

export const hostFactLines = (reads: { python: readonly HostRead[]; environment: readonly HostRead[] }): string[] => [...pythonLines(reads.python), ...environmentLines(reads.environment), ...unread(reads)];
