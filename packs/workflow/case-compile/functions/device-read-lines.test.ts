import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { checkReadLine } from '../../../../hub/dispatch/read-line.ts';
import { assertEnglish } from '../testing/english.ts';
import { hostFactLines } from './host-facts.ts';
import { deviceReadNote, HOST_LINE, HOST_PACKAGES_LINE, hostReadNote, readableLines, readFileName, wordsProblem } from './device-read-lines.ts';
import { commandTokens } from './generated/skills/command-tools/command-check/grammar.ts';
import { readonlyLinuxProblem } from './readonly-linux.ts';

// The shape of a brief the writer wrote: command-tree node blocks under headings, with sentences around them. Only the blocks are read.
const BRIEF = [
  'Product command policy (run.json command_policy): read-only prefixes /commands/widget; mutually inverse pairs on/off.',
  '',
  '## Commands cited by recomposition (3)',
  '',
  '### widget status',
  '# /commands/widget/status',
  'widget status',
  '',
  '### widget name',
  '# /commands/widget/name',
  'widget name <name:string>',
  'Read-only command under prefix /commands/show:',
  '# /commands/show/widget/name',
  '· Ref tree:aa/commands/show/widget/name@bb  src cc line 5',
  'show widget name',
  '  Show widget names',
  'Sibling commands (1 more under /commands/widget; query with cmd-lookup.ts --heads \'widget\'):',
  '· widget size <n:int>',
  '',
  '### widget peer',
  '# /commands/widget/peer',
  'widget peer <ip:ipv4>',
  'Read-only command under prefix /commands/show:',
  '# /commands/show/widget/peer',
  'show widget peer <ip:ipv4>',
  '',
  '### show widget name',
  '# /commands/show/widget/name',
  'show widget name',
  'Command is under a product-declared read-only prefix.',
  '',
  '### show statistics widget',
  '# /commands/show/statistics/widget',
  '· Ref tree:aa/commands/show/statistics/widget@dd  src cc line 9',
  'show statistics widget [<arg1:string="">] [<arg2:string="all">]',
  'Command is under a product-declared read-only prefix.',
  '',
  '### show widget log',
  '# /commands/show/widget/log',
  'show widget log <lines:int 1..100> [<level:string>]',
].join('\n');
const PREFIXES = ['/commands/show'];

test('only commands under a read-only prefix that take no parameter are named, once each', () => {
  assert.deepEqual(readableLines(BRIEF, PREFIXES), ['show widget name', 'show statistics widget'], 'the peer and log commands need a value; the configuring commands are not read-only; parameters that are all optional are left out');
  assert.deepEqual(readableLines(BRIEF, []), [], 'a product that declares no read-only prefix has nothing to read');
  assert.deepEqual(readableLines(BRIEF, PREFIXES, 0), []);
  assert.deepEqual(readableLines(BRIEF, PREFIXES, 1), ['show widget name']);
});

test('the prefixes are the product\'s, not a sentence of the brief: a sentence naming a configuring prefix reads nothing, and a prefix that is not a path reads nothing', () => {
  assert.ok(BRIEF.includes('read-only prefixes /commands/widget'));
  assert.equal(readableLines(BRIEF, PREFIXES).includes('widget status'), false, 'widget status takes no parameter but is not under a prefix the product declared');
  assert.deepEqual(readableLines(BRIEF, ['/commands/widget']), ['widget status'], 'the product decides: declared, it is read');
  assert.deepEqual(readableLines(BRIEF, ['', 'commands/show']), [], 'an empty prefix would match every header; a relative one names no node');
});

test('a path whose words are not plain command words is not a line to send', () => {
  const odd = BRIEF.replace(/widget\/name/g, 'wid%3Bget/name').replace(/show widget name/g, 'show wid;get name');
  assert.deepEqual(readableLines(odd, PREFIXES), ['show statistics widget'], 'the odd path is left out; the plain one beside it stays');
});

test('the note names the device, the commands and the files, the file already read before the one to come', () => {
  assert.equal(readFileName('show widget name'), 'show-widget-name.txt');
  assert.equal(deviceReadNote('dev0', []), undefined);
  assert.equal(deviceReadNote('dev0', [], []), undefined);
  const note = deviceReadNote('dev0', [{ line: 'show widget name', file: 'device-reads/show-widget-name.txt' }])!;
  assert.equal(note, 'What the device dev0 printed without the configuration of any case is in device-reads: "show widget name" is in show-widget-name.txt');
  const both = deviceReadNote('dev0', [{ line: 'show widget name', file: 'device-reads/show-widget-name.txt', lines: 3 }], [{ line: 'show widget size', file: 'device-reads/show-widget-size.txt' }])!;
  for (const fact of ['show widget name', 'show-widget-name.txt (3 lines)', '"show widget size" will be in show-widget-size.txt']) assert.ok(both.includes(fact), fact);
  assert.equal(both.split('device-reads').length, 2, 'the directory is said once');
  assert.ok(both.indexOf('show-widget-name.txt') < both.indexOf('show-widget-size.txt'));
  const sized = deviceReadNote('dev0', [{ line: 'show widget name', file: 'device-reads/show-widget-name.txt', lines: 1 }])!;
  assert.ok(sized.includes('show-widget-name.txt (1 line)'), 'the size of an output is said, so a listing that printed nothing is seen without opening it');
  assert.ok(deviceReadNote('dev0', [{ line: 'show widget name', file: 'device-reads/show-widget-name.txt', lines: 0 }])!.includes('show-widget-name.txt (nothing was printed)'));
});

test('the reads that writers of this case made are named, those of other cases are counted, and the environment of the hosts is left to the task, which says what is in it', () => {
  const reads = [{ host: 'host1', file: 'host-reads/host-host1.txt', lines: 4 }, ...Array.from({ length: 90 }, (_, n) => ({ host: `${n + 10}-host1-port`, file: `host-reads/${n + 10}-host1-port.txt`, lines: 1 }))];
  assert.equal(hostReadNote(reads, [], '17'), 'Reads of the test hosts are in host-reads: writers of this case read 17-host1-port.txt (1 line); 89 more stand there, their names beginning with the number of the case they were made for');
  assert.ok(!hostReadNote(reads, [], '1')!.includes('17-host1-port'), 'case 1 is not case 17');
  assert.equal(hostReadNote(reads.slice(0, 1), [], '17'), undefined);
  assert.equal(hostReadNote(reads.slice(0, 1), [{ host: 'python-host1', file: 'host-reads/python-host1.txt' }], '17'), 'Reads of the test hosts are in host-reads: python-host1.txt is being read and may not be there yet');
});

// 2026-12-23: the executor of two environments declared no read of their test hosts. Nothing was read in two compiles, and no writer was told.
test('a writer is told what could not be read, each host once', () => {
  const missed = ['host1', 'host2', 'host1'];
  assert.match(hostReadNote([], [], '17', missed)!, /not known: host1, host2$/);
  assert.equal(hostReadNote([{ host: 'host3', file: 'host-reads/env-host3.txt' }], [], '17', missed), 'Reads of the test hosts are in host-reads: not read: host1, host2');
  assert.equal(deviceReadNote('dev0', [], [], ['show widget']), 'Not read on the device dev0: show widget', 'the Hub may have refused the read, and the device was then not asked');
  assert.equal(hostReadNote([], [], '17', []), undefined);
  const out = 'while a batch of this compile is out for its test execution', read = [{ line: 'show widget', file: 'device-reads/show-widget.txt' }];
  assert.equal(deviceReadNote('dev0', [], [], ['show a'], ['show b']), `Not read on the device dev0: show a. Not read yet on the device dev0, ${out}: show b`);
  assert.ok(deviceReadNote('dev0', read, [], ['show a'], ['show b'])!.endsWith(`. Not read: show a. Not read yet, ${out}: show b`));
  assert.equal(hostReadNote([], [], '17', [], missed), `The test hosts are not read yet, ${out}, so their programs, ports, routes and Python packages are not known: host1, host2`);
  assert.equal(hostReadNote([{ host: 'host3', file: 'host-reads/env-host3.txt' }], [], '17', ['host4'], missed), `Reads of the test hosts are in host-reads: not read: host4; not read yet, ${out}: host1, host2`);
});

test('the fixed reads of a host are lines every gate on their way takes', () => {
  for (const line of [HOST_LINE, HOST_PACKAGES_LINE]) {
    assert.equal(readonlyLinuxProblem(line), null);
    assert.ok(commandTokens(line), 'the Hub reads it as whole words: no backslash inside quotes, a blank behind a closing quote');
    assert.ok(line.length <= 400, `${line.length} characters; an executor may declare that it takes no more than 400`);
  }
});

// On one of eight hosts /bin is a folder of its own, with ss in it. Left out there, ss, grep and the like were said to be on the seven others alone.
test('the read of a host brings the names of its programs, each once, from every directory of programs that it has, whether /bin is one of its own or a link', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'host-programs-')), programs = ['usr/bin/probe', 'usr/bin/x86_64-tool-ld', 'usr/bin/runtime3.8', 'usr/local/bin/meter', 'usr/sbin/sniffer'];
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const answer = (host: string, own: boolean): string => {
    for (const path of [...programs, ...(own ? ['bin/reader', 'sbin/router'] : ['usr/bin/reader', 'usr/sbin/router'])]) mkdirSync(join(root, host, path), { recursive: true });
    if (!own) for (const name of ['bin', 'sbin']) symlinkSync(`usr/${name}`, join(root, host, name));
    return spawnSync('sh', ['-c', /ls .*$/.exec(HOST_LINE)![0].replace(/ (?=\/)/g, ` ${join(root, host)}`)], { encoding: 'utf8' }).stdout;
  }, texts = [answer('host1', true), answer('host2', false)], names = (text: string): string[] => text.split('\n').filter((line) => /^\w+$/.test(line));
  assert.deepEqual(texts.map(names), Array(2).fill(['meter', 'probe', 'reader', 'router', 'sniffer']));
  const [plain] = hostFactLines({ python: [], environment: [...texts.map((text, i) => ({ host: `host${i + 1}`, text })), { host: 'host3', text: 'probe' }], run: ['probe', 'meter', 'reader', 'runtime3', 'cd'] });
  assert.ok(plain!.endsWith(' Some hosts lack a program that plans of this compile run: meter and reader are on host1 and host2.'), plain);
});

test('a line that the Hub cannot read as words is refused before it is sent, exactly where the Hub refuses it, with the character that does it', () => {
  const taken = ['uname -sr', 'ss -tlnp | grep -E "80|443"', "grep 'a b' /etc/hosts", 'grep "a\\"b" x', "grep 'a\\\\b' x", 'cut -d " " -f1', `awk -F"," '{print $1}' x`, 'grep a\\|b x', '""'];
  const refused: Array<[string, string, string]> = [
    ['ss -tlnp | grep "80\\|443"', '\\|', 'is a backslash inside quotes, where the Hub takes one only before " or another backslash. grep -E "a|b" needs none, and neither does [.] for a plain dot'],
    ["sed -n 's/^\\(a\\).*/x/p' x", '\\(', "is a backslash inside quotes, where the Hub takes one only before ' or another backslash. grep -E \"a|b\" needs none, and neither does [.] for a plain dot"],
    [`find / -name "a"'b'`, "'b'", 'stands right behind a closing quote, where the Hub wants a blank'],
    ['cut -d" " -f1', '" -f1', 'opens a quote that is not closed. To the Hub a quote opens at the start of a word only: -d " " is read as it is meant, and -d" " is not'],
    ['grep "a b', '"a', 'opens a quote that is not closed. To the Hub a quote opens at the start of a word only: -d " " is read as it is meant, and -d" " is not'],
  ];
  for (const line of taken) assert.deepEqual([wordsProblem(line), checkReadLine(line, '.*').ok], [null, true], line);
  for (const [line, from, says] of refused) {
    const at = line.indexOf(from), said = wordsProblem(line)!;
    assertEnglish(said); assert.equal(checkReadLine(line, '.*').ok, false, line);
    assert.ok(said.startsWith(`character ${at + 1}, in "`) && said.endsWith(`, ${says}`), `${line}: ${said}`);
  }
  for (const [line, has] of [[`grep ${'a'.repeat(2000)}`, '2005 characters and 2 words'], [Array.from({ length: 321 }, () => 'a').join(' '), '641 characters and 321 words']] as const) assert.deepEqual([wordsProblem(line), checkReadLine(line, '.*').ok], [`the Hub takes at most 2000 characters and 320 words, and this line has ${has}`, false]);
});

test('the read of the packages shows the version of python3 and the packages of every folder of Python, without running Python, in a short answer', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'host-read-')), put = (path: string): void => { mkdirSync(join(root, path), { recursive: true }); };
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const system = 'usr/lib/python3/dist-packages', local = 'usr/local/lib/python3.8/dist-packages';
  for (const path of ['usr/bin', 'usr/lib64', 'usr/local/bin', `${system}/yaml`, `${system}/PyYAML-5.3.1.egg-info`, `${system}/python_apt-2.0.0+ubuntu1.egg-info`, `${system}/entrypoints.egg-info`, `${local}/h2`, `${local}/h2-4.1.0.dist-info`, `${local}/hpack-4.0.0.dist-info`, `${local}/setuptools/_vendor/zipp-3.19.2.dist-info`, 'usr/lib/python2.7/dist-packages/old-1.0.egg-info', 'usr/lib/systemd/user-info']) put(path);
  for (let n = 0; n < 80; n++) put(`${system}/package_${n}-1.${n}.0.egg-info`);
  symlinkSync('python3.8', join(root, 'usr/bin/python3'));
  const answer = spawnSync('sh', ['-c', HOST_PACKAGES_LINE.replaceAll('/usr/', `${root}/usr/`)], { encoding: 'utf8' }).stdout.replaceAll(root, ''), rows = answer.split('\n');
  assert.ok(rows.some((row) => row.endsWith('/usr/bin/python3 -> python3.8')), answer);
  const of = (folder: string): string[] => rows.find((row) => row.startsWith(`/${folder}: `))?.split(' ').slice(1) ?? [];
  assert.deepEqual(of(local), ['h2-4.1.0', 'hpack-4.0.0'], 'what a package brings along inside itself is not installed');
  for (const name of ['PyYAML-5.3.1', 'python_apt-2.0.0+ubuntu1', 'entrypoints', 'package_79-1.79.0']) assert.ok(of(system).includes(name), name);
  assert.equal(of(system).length, 83);
  assert.doesNotMatch(answer, /old-1\.0|user-info/);
  assert.ok(of(system).join(' ').length + of(local).join(' ').length < 2000);
});
