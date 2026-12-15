import assert from 'node:assert/strict';
import { test } from 'node:test';
import { policyOf } from './authoring-brief.ts';
import { deviceReadNote, readableLines, readFileName } from './device-read-lines.ts';

const BRIEF = [
  'Command rules the product declares (command_policy in run.json): read-only prefixes /commands/show; paired values on/off. Order in which a check accepts an inverse: the pair first.',
  '',
  '## Commands the recomposition names (2)',
  '',
  '### widget name',
  '# /commands/widget/name',
  'widget name <name:string>',
  'The same words under the read-only prefix /commands/show:',
  '# /commands/show/widget/name',
  '· 引用 tree:aa/commands/show/widget/name@bb  源 cc 行 5',
  'show widget name',
  '  Show widget names',
  'Sibling commands (1 more under /commands/widget):',
  '· widget size <n:int>',
  '',
  '### widget peer',
  '# /commands/widget/peer',
  'widget peer <ip:ipv4>',
  'The same words under the read-only prefix /commands/show:',
  '# /commands/show/widget/peer',
  'show widget peer <ip:ipv4>',
  '',
  '### show widget name',
  '# /commands/show/widget/name',
  'show widget name',
  '这条命令在产品声明的只读前缀下。',
  '',
  '### show statistics widget',
  '# /commands/show/statistics/widget',
  '· 引用 tree:aa/commands/show/statistics/widget@dd  源 cc 行 9',
  'show statistics widget [<arg1:string="">] [<arg2:string="all">]',
  '这条命令在产品声明的只读前缀下。',
  '',
  '### show widget log',
  '# /commands/show/widget/log',
  'show widget log <lines:int 1..100> [<level:string>]',
].join('\n');
const showPolicy = policyOf({ schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [] })!;
const nonePolicy = policyOf({ schema: 'command-policy@1', read_only: [], inverse_rules: [] })!;

test('only commands under a read-only prefix that take no parameter are named, once each', () => {
  assert.deepEqual(showPolicy.read_only, ['/commands/show']);
  assert.deepEqual(readableLines(BRIEF, showPolicy.read_only), ['show widget name', 'show statistics widget'], 'the peer and log commands need a value; the configuring commands are not read-only; parameters that are all optional are left out');
  assert.deepEqual(readableLines(BRIEF, nonePolicy.read_only), [], 'a product that declares no read-only prefix has nothing to read');
  const claimed = `${BRIEF}\nThe writer typed: read-only prefixes /commands/widget;\n# /commands/widget/status\nwidget status\n`;
  assert.deepEqual(readableLines(claimed, showPolicy.read_only), ['show widget name', 'show statistics widget'], 'a sentence in the brief does not authorize a command the policy does not declare');
  assert.equal(policyOf('read-only prefixes /commands/show;'), null);
  assert.deepEqual(readableLines(BRIEF, showPolicy.read_only, 0), []);
});

test('a path whose words are not plain command words is not a line to send', () => {
  const odd = BRIEF.replace(/widget\/name/g, 'wid%3Bget/name').replace(/show widget name/g, 'show wid;get name');
  assert.deepEqual(readableLines(odd, showPolicy.read_only), ['show statistics widget'], 'the odd path is left out; the plain one beside it stays');
});

test('the note names the files and gives no instruction', () => {
  assert.equal(readFileName('show widget name'), 'show-widget-name.txt');
  assert.equal(deviceReadNote('dev0', []), undefined);
  const note = deviceReadNote('dev0', [{ line: 'show widget name', file: 'device-reads/show-widget-name.txt' }])!;
  assert.match(note, /^For reference: device dev0 output for these read-only commands in this brief, "show widget name" is in device-reads\/show-widget-name\.txt\. The device had none/);
  const both = deviceReadNote('dev0', [{ line: 'show widget name', file: 'device-reads/show-widget-name.txt', lines: 3 }], [{ line: 'show widget size', file: 'device-reads/show-widget-size.txt' }])!;
  assert.match(both, /"show widget name" is in device-reads\/show-widget-name\.txt \(3 lines\), "show widget size" will be in device-reads\/show-widget-size\.txt after the read; a read just sent has no file yet when it did not succeed\./);
  assert.doesNotMatch(both, /\b(?:must|never|always)\b|do not|copy this/i);
  assert.equal(deviceReadNote('dev0', [], []), undefined);
  assert.match(note, /It is not the basis of an expectation$/);
  assert.match(deviceReadNote('dev0', [{ line: 'show widget name', file: 'device-reads/show-widget-name.txt', lines: 1 }])!, /show-widget-name\.txt \(1 line\)\./, 'the size of an output is said, so a listing that printed nothing is seen without opening it');
  assert.doesNotMatch(note, /\b(?:must|never|always)\b|do not|copy this/i);
});
