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

// A writer was told of the ports in use, and not that they were those of TCP: the server of his plan needed a port of UDP that another program had, and one that was free looked taken.
test('the ports of UDP are told beside those of TCP, and where nobody has read them', () => {
  const both = (host: string, rows: string[]) => ({ host, text: ['# Read-only output of host (read 2026-01-03T10:00:00.000Z).', '# It shows the tools of the host.', 'Netid State Recv-Q Send-Q Local Address:Port Peer Address:Port', ...rows].join('\n') });
  const lines = (environment: Array<{ host: string; text: string }>): string[] => hostFactLines({ python: [], environment }).filter((line) => line.includes(' ports '));
  assert.deepEqual(lines([both('host1', ['udp UNCONN 0 0 *:69 *:*', 'udp UNCONN 0 0 192.0.2.53%lo:53 *:*', 'tcp LISTEN 0 128 *:443 *:*']), both('host2', ['udp UNCONN 0 0 [::]:69 [::]:*', 'tcp LISTEN 0 128 *:22 *:*'])]), [
    '- TCP ports in use: host1 443; host2 22 (read 2026-01-03).', '- UDP ports in use: 69 on host1 and host2; host1 also 53 (read 2026-01-03).']);
  assert.deepEqual(lines([both('host1', ['tcp LISTEN 0 128 *:22 *:*'])]), ['- TCP ports in use: host1 22 (read 2026-01-03).', '- UDP ports in use: none (read 2026-01-03).']);
  assert.deepEqual(lines([read('host1', [22], [])]), ['- TCP ports in use: host1 22 (read 2026-01-03).', '- The UDP ports of host1 were not read.'], 'a read of a pack before 3.55.0');
});

test('the ports that every host has in use stand once, and the others by host', () => {
  assert.deepEqual(hostFactLines({ python: [], environment: [read('host1', [80, 22, 8001, 8002, 8003], []), read('host2', [22], []), read('host3', [22, 443], [])] }), [
    '- TCP ports in use: 22 on host1, host2 and host3; host1 also 80, 8001-8003; host3 also 443 (read 2026-01-03).', '- The UDP ports of host1, host2 and host3 were not read.',
    '- In host-reads (read 2026-01-03), host-<host>.txt has the routes of a host and each program without a dot or a dash in its name.']);
  assert.equal(hostFactLines({ python: [], environment: [read('host1', [22, 80], [])] })[0], '- TCP ports in use: host1 22, 80 (read 2026-01-03).');
});

// "22, 53, 80 on each of them" stood behind the names of eight hosts of which three had been read.
test('no port is said of a host that was not read: the hosts of the common ports are named unless they are those of the line above', () => {
  const python3 = ['host1', 'host2', 'host3'].map((host) => python(host, '3.8', [])), ports = (hosts: string[]): string => hostFactLines({ python: python3, environment: hosts.map((host) => read(host, [22], [])) }).find((line) => line.startsWith('- TCP ports'))!;
  assert.equal(ports(['host1', 'host2', 'host3']), '- TCP ports in use: 22 on each of them (read 2026-01-03).');
  assert.equal(ports(['host1', 'host3']), '- TCP ports in use: 22 on host1 and host3 (read 2026-01-03).');
  assert.equal(hostFactLines({ python: python3, environment: [read('host1', [22], []), read('host2', [22], []), read('host3', [], [])] })[1], '- TCP ports in use: 22 on host1 and host2 (read 2026-01-03).', 'nor of one that has none');
});

test('until a host is read anew, the read of a pack before 3.43 tells its ports and the tools that it found there', () => {
  const python3 = ['host1', 'host2', 'host3'].map((host) => python(host, '3.8', [])), before = (host: string) => ({ host, text: `# 主机 ${host} 的只读输出（2026-01-02T10:00:00.000Z 读到）\nLinux 5.4.0\n/usr/bin/probe\nState   Recv-Q  Send-Q\nLISTEN   0        128      127.0.0.1:22   *:*` });
  assert.deepEqual(hostFactLines({ python: python3, environment: [], before: [before('host1'), before('host2')] }).slice(1), [
    '- probe is on host1 and host2.',
    '- TCP ports in use: 22 on host1 and host2 (read 2026-01-02).', '- The UDP ports of host1 and host2 were not read.',
    '- In host-reads (read 2026-01-01 to 2026-01-03), python-<host>.txt has the Python packages of the operating system of a host.',
    '- The ports, programs and routes of host3 were not read.',
    '- The routes and the other programs of host1 and host2 were not read.']);
  const mixed = hostFactLines({ python: python3, environment: [read('host1', [22, 80], ['probe']), read('host3', [22], [])], before: [before('host2')], run: ['probe'] }).filter((line) => !line.startsWith('- The UDP'));
  assert.deepEqual(mixed.slice(1, 3), ['- probe is on host2.', '- TCP ports in use: 22 on each of them; host1 also 80 (read 2026-01-02 to 2026-01-03).']);
  assert.ok(mixed[3]!.endsWith(' Some hosts lack a program that plans of this compile run: probe is on host1.'), mixed[3]);
  assert.deepEqual(mixed.slice(4), ['- The routes and the other programs of host2 were not read.']);
});

test('of the programs that plans run those are named that some of the hosts lack, and none that nobody can tell: one that no host has may be of the shell itself, and a list that was cut may miss any', () => {
  const said = (environment: ReturnType<typeof read>[], run: string[]): string => hostFactLines({ python: [], environment, run }).at(-1)!.replace(/^.* in its name\./, '');
  const hosts = [read('host1', [], ['probe', 'meter']), read('host2', [], ['probe', 'meter']), read('host3', [], ['probe'])];
  assert.equal(said(hosts, ['cd', 'meter', 'probe']), ' Some hosts lack a program that plans of this compile run: meter is on host1 and host2.');
  assert.equal(said([read('host1', [], ['probe', 'meter', 'sniffer']), read('host2', [], ['probe', 'meter']), read('host3', [], [])], ['meter', 'probe', 'sniffer']), ' Some hosts lack a program that plans of this compile run: meter and probe are on host1 and host2; sniffer is on host1.', 'once for the hosts that have the same');
  assert.equal(said(hosts, ['cd', 'probe']), '');
  assert.equal(said([...hosts.slice(0, 2), read('host3', [], ['probe'], true)], ['meter', 'probe']), ' The list of host3 was cut, so a program can be there that it does not have.');
});

test('a host of which only the packages were read is not passed over: the others would seem to be the only ones with a program', () => {
  const packages = [python('host1', '3.8', []), python('host2', '3.8', []), python('host3', '3.8', [])];
  assert.equal(hostFactLines({ python: packages, environment: [read('host1', [22], ['probe'])] }).at(-1), '- The ports, programs and routes of host2 and host3 were not read.');
  assert.equal(hostFactLines({ python: packages, environment: [] }).length, 2);
});
