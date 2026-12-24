import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hostFactLines } from './host-facts.ts';

const python = (host: string, version: string, rows: string[]) => ({ host, text: [`# Read-only output of host ${host} for "find" (read 2026-01-0${host.at(-1)}T10:00:00.000Z).`, `  1 0 lrwxrwxrwx 1 root root 9 Mar 13 2020 /usr/bin/python3 -> python${version}`, '/usr/lib/python3/dist-packages: system-1.0 other-2.0', ...rows].join('\n') });

test('the packages that were put on every host stand once, and what one host has beside them stands with its name', () => {
  const same = '/usr/local/lib/python3.8/dist-packages: wire-4.1.0 frames-6.0.1';
  const [line] = hostFactLines({ python: [python('host1', '3.8', [same]), python('host2', '3.8', [`${same} trees-4.9.1`, '/usr/local/lib/python3.5/dist-packages: wire-2.6.2'])], environment: [] });
  assert.equal(line, '- Python 3.8 is on host1 and host2, each with the packages frames 6.0.1 and wire 4.1.0 in /usr/local/lib/python3.8/dist-packages. host2 also has trees 4.9.1. The packages of the operating system are in host-reads/python-<host>.txt (read 2026-01-01 to 2026-01-02).');
  assert.match(hostFactLines({ python: [python('host1', '3.8', [same]), python('host2', '3.10', [])], environment: [] })[0]!, /^- Python 3\.8 is on host1, Python 3\.10 is on host2\. host1 also has frames 6\.0\.1 and wire 4\.1\.0\./);
  assert.deepEqual(hostFactLines({ python: [{ host: 'host1', text: 'find: no such file' }], environment: [] }), [], 'a host without python3 is not said to have it');
});

test('a host of which only the packages were read is not passed over: the others would seem to be the only ones with a tool', () => {
  const read = (host: string) => ({ host, text: '# read 2026-01-03T10:00:00.000Z\n/usr/bin/curl' }), packages = [python('host1', '3.8', []), python('host2', '3.8', []), python('host3', '3.8', [])];
  assert.deepEqual(hostFactLines({ python: packages, environment: [read('host1')] }).slice(-2), ['- curl is on host1.', '- Of host2 and host3 this list has neither the tools nor the ports.']);
  assert.equal(hostFactLines({ python: packages, environment: [] }).length, 1);
});

test('the tools stand once for the hosts that have the same, and the ports in use by host', () => {
  const read = (host: string, tools: string[], ports: number[]) => ({ host, text: ['# read 2026-01-03T10:00:00.000Z', 'Linux 5.4.0', ...tools.map((tool) => `/usr/bin/${tool}`), 'State Recv-Q Send-Q Local Address:Port Peer Address:Port', ...ports.map((port) => `LISTEN 0 128 127.0.0.1:${port} *:*`), 'LISTEN 0 128 [::]:22 [::]:*'].join('\n') });
  assert.deepEqual(hostFactLines({ python: [], environment: [read('host1', ['curl', 'openssl', 'python3'], [80, 22, 8001, 8002, 8003]), read('host2', ['curl', 'openssl'], [22])] }), [
    '- curl and openssl are on host1 and host2.', '- Ports in use: host1 22, 80, 8001-8003; host2 22 (read 2026-01-03).']);
});
