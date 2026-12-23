import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repeatedReads, scriptLines, type DeviceCall } from './packet-facts.ts';

// A script that takes a number of four bytes for one of two, as a real one did, and so can never print the text its check looks for.
const PROBE = `import sys
SEEN = []
def short(raw):
 if len(raw) >= 2:
  return raw[0] * 256 + raw[1]
 return -1
def other(raw):
 code = raw[3]
 return code
def main():
 raw = bytes([0, 0, 0, 9])
 code = short(raw)
 print("PEER answered code=" + str(code))
 if code == 9:
  SEEN.append(code)
 if len(SEEN) > 0:
  print("RESULT ANSWER_OK")
 else:
  print("RESULT NO_ANSWER")
main()
print("LISTEN")
`;
const check = (text: string, call: string, output: string[] = [], id = 'F1') => ({ id, text, call, output });
const numbers = (found: ReturnType<typeof scriptLines>): Array<[string, number[]]> => found.map((one) => [one.script, one.lines.map(({ line }) => line)]);

test('of a text that a script of the plan prints the lines are given that it depends on, by their numbers, and what a line printed in the run; a name of another function is another name', () => {
  const call = 'bench.printed on host1: probe.py', found = scriptLines([check('RESULT ANSWER_OK', call, ['PEER answered code=0', 'RESULT NO_ANSWER'])], [call], [{ name: 'probe.py', text: PROBE }]);
  assert.deepEqual(numbers(found), [['probe.py', [2, 3, 4, 5, 6, 12, 13, 14, 15, 16, 17]]]);
  assert.deepEqual(found[0]!.lines.filter((one) => one.printed !== undefined), [{ line: 13, text: ' print("PEER answered code=" + str(code))', printed: 'PEER answered code=0' }]);
  assert.deepEqual([found[0]!.kind, found[0]!.checks, found[0]!.lines[3]!.text], ['computed', ['F1'], '  return raw[0] * 256 + raw[1]']);
});

test('a text with a value in it is found by the words around the value, whatever form puts it in, and a line that only has a few of its letters is not it', () => {
  const lines = (print: string, text: string): number[] => numbers(scriptLines([check(text, 'h: count.py')], ['h: count.py'], [{ name: 'count.py', text: `def out(words):\n    print(words, flush=True)\ngot = [1]\n${print}` }]))[0]?.[1] ?? [];
  for (const print of ['print("SUM REPLIES=%d;" % len(got))', 'print(f"SUM REPLIES={len(got)};")', 'print("SUM REPLIES=" + str(len(got)) + ";")', 'out("SUM REPLIES={};".format(len(got)))']) assert.deepEqual(lines(print, 'SUM REPLIES=3;'), [3, 4], print);
  assert.deepEqual(lines('print("SUM %s=%d;" % (name, len(got)))', 'SUM REPLIES=3;'), [], 'the word that tells the texts apart is not in the line');
  for (const line of ['if state == "SUM REPLIES=3;": pass', 'peer.sendall(b"SUM REPLIES=3;")']) assert.deepEqual(lines(line, 'SUM REPLIES=3;'), [], 'it prints nothing');
});

test('the script is the one the call names, or the one whose output went into the file the call reads; what another command says is not laid at its door', () => {
  const programs = [{ name: '/tmp/probe.py', text: PROBE }, { name: '/tmp/peer.py', text: PROBE.replaceAll('RESULT', 'PEER') }];
  const start = 'host1.shell: nohup python3 /tmp/probe.py 192.0.2.9 >/tmp/probe.log 2>/dev/null &', peer = 'host1.shell: nohup python3 /tmp/peer.py >/tmp/peer.log 2>/dev/null &';
  const script = (call: string, text = 'RESULT ANSWER_OK'): string[] => numbers(scriptLines([check(text, call)], [start, peer, call], programs)).map(([name]) => name);
  assert.deepEqual(script('host1.shell: timeout 20 python3 /tmp/probe.py 192.0.2.9'), ['/tmp/probe.py']);
  assert.deepEqual(script('host1.shell: tail -n 5 /tmp/probe.log'), ['/tmp/probe.py']);
  assert.deepEqual(script('host1.shell: cat /tmp/peer.log', 'PEER ANSWER_OK'), ['/tmp/peer.py']);
  assert.deepEqual(script('host1.shell: cat /tmp/peer.log'), [], 'the text is not among the words of that script');
  assert.deepEqual(script('host1.shell: ss -tln 2>/dev/null | grep 18080', 'LISTEN'), [], 'ss prints this word, and a script of the same host has it too');
});

const read = (number: string, command: string, reply: string[] | null, reads: string | null = '/commands/show/widget%20table'): DeviceCall => ({ number, command, reads, reply });
const ROW = '192.0.2.7   5012 ->  w1   11(s)';

test('of a read-only command that was sent more than once with nothing between that changes the device it is said how many replies have what a check looks for', () => {
  const calls = [read('[3]', 'widget on', [], null), read('[4]', 'show widget table', ['name']), read('[5]', 'show widget table 100', ['name', ROW]), read('[6]', 'show widget table "age<=60"', ['name'])];
  const checks = [{ id: 'F1', text: 'w1', number: '[4]' }, { id: 'F2', text: '192.0.2.7 5012', number: '[4]' }, { id: 'F3', text: 'w2', number: '[6]' }];
  assert.deepEqual(repeatedReads(calls, checks), [{ kind: 'computed', command: 'show widget table', calls: calls.slice(1).map(({ number, command }) => ({ number, command })), known: 3, checks: [{ ids: ['F1', 'F2'], in: ['[5]'] }, { ids: ['F3'], in: [] }] }]);
});

test('a change of the device between two reads parts them, a reply that is not known is not counted, and one known reply says nothing', () => {
  const change = read('[5]', 'widget off', [], null), checks = [{ id: 'F1', text: 'w1', number: '[6]' }];
  assert.deepEqual(repeatedReads([read('[4]', 'show widget table', [ROW]), change, read('[6]', 'show widget table', ['name'])], checks), []);
  assert.deepEqual(repeatedReads([read('[4]', 'show widget table', [ROW]), read('[6]', 'show widget table', null)], checks), []);
  const [found] = repeatedReads([read('[4]', 'show widget table', null), read('[6]', 'show widget table', ['name']), read('[7]', 'show widget table', [ROW]), read('[8]', 'show widget log', [ROW], '/commands/show/widget%20log')], checks);
  assert.deepEqual([found!.calls.length, found!.known, found!.checks], [3, 2, [{ ids: ['F1'], in: ['[7]'] }]]);
  assert.deepEqual(repeatedReads([read('[4]', 'show widget table', [ROW]), read('[6]', 'show widget table', ['name'])], []), [], 'no failed check reads it');
});
