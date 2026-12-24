import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hostFactLines } from './host-facts.ts';

const python = (host: string, version: string, rows: string[]) => ({ host, text: [`# Read-only output of host ${host} for "find" (read 2026-01-0${host.at(-1)}T10:00:00.000Z).`, `  1 0 lrwxrwxrwx 1 root root 9 Mar 13 2020 /usr/bin/python3 -> python${version}`, '/usr/lib/python3/dist-packages: system-1.0 other-2.0', ...rows].join('\n') });

test('the packages that were put on every host stand once, and what one host has beside them stands with its name', () => {
  const same = '/usr/local/lib/python3.8/dist-packages: wire-4.1.0 frames-6.0.1';
  assert.deepEqual(hostFactLines({ python: [python('host1', '3.8', [same]), python('host2', '3.8', [`${same} trees-4.9.1`, '/usr/local/lib/python3.5/dist-packages: wire-2.6.2'])], environment: [] }), [
    '- Python 3.8 is on host1 and host2, each with the packages frames 6.0.1 and wire 4.1.0 in /usr/local/lib/python3.8/dist-packages. host2 also has trees 4.9.1.',
    '- In host-reads (read 2026-01-01 to 2026-01-02), python-<host>.txt has the Python packages of the operating system of a host.']);
  assert.match(hostFactLines({ python: [python('host1', '3.8', [same]), python('host2', '3.10', [])], environment: [] })[0]!, /^- Python 3\.8 is on host1, Python 3\.10 is on host2\. host1 also has frames 6\.0\.1 and wire 4\.1\.0\./);
});

const read = (host: string, ports: number[], programs: string[], cut = false) => ({ host, text: [`# Read-only output of host ${host} for "uname" (read 2026-01-03T10:00:00.000Z). The host reports it itself${cut ? '. The output was too long and is cut' : ''}`, '# It shows the tools of the host.', 'Linux 5.4.0', 'State Recv-Q Send-Q Local Address:Port Peer Address:Port', ...ports.map((port) => `LISTEN 0 128 127.0.0.1:${port} *:*`), '192.0.2.0/24 dev eth0 proto kernel scope link', '/usr/bin:', ...programs].join('\n') });

test('the ports that every host has in use stand once, and the others by host', () => {
  assert.deepEqual(hostFactLines({ python: [], environment: [read('host1', [80, 22, 8001, 8002, 8003], []), read('host2', [22], []), read('host3', [22, 443], [])] }), [
    '- Ports in use: 22 on each of them; host1 80, 8001-8003; host3 443.',
    '- In host-reads (read 2026-01-03), host-<host>.txt has the routes of a host and each program without a dot or a dash in its name.']);
  assert.equal(hostFactLines({ python: [], environment: [read('host1', [22, 80], [])] })[0], '- Ports in use: host1 22, 80.');
});

test('of the programs that plans run those are named that some of the hosts lack, and none that nobody can tell: one that no host has may be of the shell itself, and a list that was cut may miss any', () => {
  const said = (environment: ReturnType<typeof read>[], run: string[]): string => hostFactLines({ python: [], environment, run }).at(-1)!.replace(/^.* in its name\./, '');
  const hosts = [read('host1', [], ['probe', 'meter']), read('host2', [], ['probe', 'meter']), read('host3', [], ['probe'])];
  assert.equal(said(hosts, ['cd', 'meter', 'probe']), ' Of the programs that plans of this compile run there, meter is on host1 and host2 alone.');
  assert.equal(said(hosts, ['cd', 'probe']), '');
  assert.equal(said([...hosts.slice(0, 2), read('host3', [], ['probe'], true)], ['meter', 'probe']), ' The list of host3 was cut, so a program can be there that it does not have.');
});

test('a host of which only the packages were read is not passed over: the others would seem to be the only ones with a program', () => {
  const packages = [python('host1', '3.8', []), python('host2', '3.8', []), python('host3', '3.8', [])];
  assert.equal(hostFactLines({ python: packages, environment: [read('host1', [22], ['probe'])] }).at(-1), '- The ports, programs and routes of host2 and host3 were not read.');
  assert.equal(hostFactLines({ python: packages, environment: [] }).length, 2);
});
