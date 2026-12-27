import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { HOST_FOLDER, packageAnswers } from '../testing/python-package.ts';
import { pythonHosts } from './host-packages.ts';

const head = '# Read-only output of a host\n# It shows the host as it is\n', link = ' 1 0 lrwxrwxrwx 1 root root 9 Jan 1 2020 /usr/bin/python3 -> python3.8\n';

test('the packages of a host are those its Python has, each with what was read of it; a later scope takes its own reads first and what it lacks from the compile it belongs to', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cc-host-packages-')), put = (path: string, text: string): void => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), head + text); };
  const [older, newer] = ['wire-4.1.0', 'wire-4.2.0'].map((name) => packageAnswers(name, { 'wire.py': `VERSION_${name.slice(-3, -2)} = 1\n` })) as [ReturnType<typeof packageAnswers>, ReturnType<typeof packageAnswers>];
  assert.equal(await pythonHosts(root, join(root, 'plan-run')), null);
  put('host-reads/python-host1.txt', `${link}${HOST_FOLDER}: frames-6.0.1 wire-4.1.0\n/usr/lib/python3/dist-packages: yaml-5.3\n`); put('host-reads/python-host2.txt', `${link}/usr/local/lib/python3.5/dist-packages: wire-4.1.0\n`); put('host-reads/python-host3.txt', 'find: Permission denied\n');
  put('host-reads/python-host4.txt', `${link} 1 0 -rwxr-xr-x 1 root root 9 Jan 1 2020 /usr/local/bin/python3\n${HOST_FOLDER}: wire-4.1.0\n`); put('host-reads/python-host5.txt', `${link}${HOST_FOLDER}: wire-4.1.0\n`);
  put('host-reads/names-wire-4.1.0.txt', older.structure); put('host-reads/names-wire-4.1.0-values.txt', older.values); put('host-reads/env-host1.txt', 'Linux\n');
  const hosts = async (run: string) => { const found = (await pythonHosts(root, join(root, run)))!; return { digest: found.digest, all: [...found.hosts].map(([host, { version, packages, all }]) => [host, version, all, packages.map((one) => [one.name, one.version, [...one.names.modules.get('wire')!.names]])]) }; };
  const first = await hosts('plan-run');
  assert.deepEqual(first.all, [['host1', [3, 8], false, [['wire', '4.1.0', ['VERSION_1']]]], ['host2', [3, 8], true, []], ['host5', [3, 8], true, [['wire', '4.1.0', ['VERSION_1']]]]],
    'a package that was not read, one of another Python, a host that said nothing and one with a second python3 are left out');
  assert.deepEqual(await hosts('rework-2/plan-run'), first);
  put('compile-scopes/2/host-reads/python-host1.txt', `${link}${HOST_FOLDER}: wire-4.2.0\n`); put('compile-scopes/2/host-reads/names-wire-4.2.0.txt', newer.structure); put('compile-scopes/2/host-reads/names-wire-4.2.0-values.txt', newer.values);
  const second = await hosts('compile-scopes/2/plan-run');
  assert.deepEqual(second.all, [['host1', [3, 8], true, [['wire', '4.2.0', ['VERSION_2']]]], first.all[1], first.all[2]]);
  assert.notEqual(second.digest, first.digest);
  assert.deepEqual(await hosts('plan-run'), first, 'the first scope does not see the reads of a later one');
});

test('an answer that was cut off is taken together with those that go on with it, up to the first that is not there', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cc-host-packages-')), put = (name: string, text: string): void => { mkdirSync(join(root, 'host-reads'), { recursive: true }); writeFileSync(join(root, 'host-reads', name), head + text); };
  const files = Object.fromEntries(['a', 'b', 'c'].map((name) => [`wire/${name}.py`, `FIRST_${name} = 1\nSECOND_${name} = 2\n`])), all = packageAnswers('wire-4.1.0', files), on = (after: number) => packageAnswers('wire-4.1.0', files, after), cut = (text: string, path: string): string => text.slice(0, text.lastIndexOf(`/${path}\n`) + path.length + 2);
  put('python-host1.txt', `${link}${HOST_FOLDER}: wire-4.1.0\n`); put('names-wire-4.1.0.txt', cut(all.structure, 'wire/b.py')); put('names-wire-4.1.0-values.txt', cut(all.values, 'wire/c.py'));
  const modules = async (): Promise<unknown> => { const [one] = (await pythonHosts(root, join(root, 'plan-run')))!.hosts.get('host1')!.packages; return [[...one!.names.modules.keys()], one!.names.whole]; };
  assert.deepEqual(await modules(), [['wire.a'], false]);
  put('names-wire-4.1.0-values.part2.txt', on(2).values);
  assert.deepEqual(await modules(), [['wire.a'], false]);
  put('names-wire-4.1.0.part2.txt', cut(on(1).structure, 'wire/c.py'));
  assert.deepEqual(await modules(), [['wire.a', 'wire.b'], false]);
  put('names-wire-4.1.0.part3.txt', on(2).structure);
  assert.deepEqual(await modules(), [['wire.a', 'wire.b', 'wire.c'], true]);
});
