import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deviceReadNote, hostReadNote, readableLines, readFileName } from './device-read-lines.ts';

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
  for (const fact of ['dev0', 'show widget name', 'device-reads/show-widget-name.txt']) assert.ok(note.includes(fact), fact);
  const both = deviceReadNote('dev0', [{ line: 'show widget name', file: 'device-reads/show-widget-name.txt', lines: 3 }], [{ line: 'show widget size', file: 'device-reads/show-widget-size.txt' }])!;
  for (const fact of ['show widget name', 'device-reads/show-widget-name.txt', '3', 'show widget size', 'device-reads/show-widget-size.txt']) assert.ok(both.includes(fact), fact);
  assert.ok(both.indexOf('show-widget-name.txt') < both.indexOf('show-widget-size.txt'));
  const sized = deviceReadNote('dev0', [{ line: 'show widget name', file: 'device-reads/show-widget-name.txt', lines: 1 }])!;
  assert.ok(sized.includes('show-widget-name.txt (1 line)'), 'the size of an output is said, so a listing that printed nothing is seen without opening it');
});

test('the snapshots of every host are listed, the reads of other writers are counted, and those of this case are named', () => {
  const reads = [{ host: 'host1', file: 'host-reads/env-host1.txt', lines: 4 }, ...Array.from({ length: 90 }, (_, n) => ({ host: `${n + 10}-host1-port`, file: `host-reads/${n + 10}-host1-port.txt`, lines: 1 }))];
  const note = hostReadNote(reads, [], '17')!;
  for (const fact of ['host-reads/env-host1.txt (4 lines)', 'host-reads/17-host1-port.txt', '89 more']) assert.ok(note.includes(fact), fact);
  assert.ok(!note.includes('18-host1-port') && note.length < 600);
  assert.ok(!hostReadNote(reads, [], '1')!.includes('17-host1-port'), 'case 1 is not case 17');
});
