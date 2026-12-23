import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dividedReplies, scriptLines, type DeviceCall } from './packet-facts.ts';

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

test('of a text that a script of the plan prints the lines are given that it depends on, by their numbers, and what one of them printed in the run; a name of another function is another name', () => {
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

const sliced = (text: string, want: string, output: string[] = []): Array<[number, string?]> => scriptLines([check(want, 'h: run.py', output)], ['h: run.py'], [{ name: 'run.py', text }])[0]!.lines.map(({ line, printed }) => (printed === undefined ? [line] : [line, printed]));

test('no line is given without the branches it stands in, however far above it they are, and an else goes with its own line', () => {
  // Of a real script the line that tells the frames apart was left out: it stood two branches above the one that counts.
  const count = ['seen = set()', 'for kind, stream in frames():', '    if kind == 8:', '        if stream == 0:', '            note(stream)', '        else:', '            if stream in opened:', '                seen.add(stream)', 'print("COUNT=%d;" % len(seen))'].join('\n');
  assert.deepEqual(sliced(count, 'COUNT=3;').map(([line]) => line), [1, 2, 3, 4, 6, 7, 8, 9]);
  assert.deepEqual(sliced(['if ready:', '    start()', 'for one in peers:', '    if one.up: break', 'else:', '    print("NO PEER IS UP")'].join('\n'), 'NO PEER IS UP'), [[3], [5], [6]], 'the else of a loop has nothing to do with the if before it');
});

test('a line of the output stands behind the line that wrote it, and behind none where two of them can have', () => {
  const script = ['if sent:', '    print("SEND=1")', 'if ended:', '    print("END=1")', 'if first:', '    print("CLOSED")', 'elif second:', '    print("CLOSED")'].join('\n');
  assert.deepEqual(sliced(script, 'END=1', ['SEND=1']), [[1], [2, 'SEND=1'], [3], [4]], 'the check finds END=1 in SEND=1 too, but only one line wrote it');
  assert.deepEqual(sliced(script, 'CLOSED', ['CLOSED']), [[5], [6], [7], [8]]);
});

test('a name that is not called is no function, though a function has it', () => {
  const script = ['class Peer:', '    def text(self, data):', '        return data.decode()', 'def size(data):', '    return len(data)', 'text = take()', 'print("GOT %s of %d" % (text, size(text)))'].join('\n');
  assert.deepEqual(sliced(script, 'GOT ok of 2').map(([line]) => line), [4, 5, 6, 7]);
});

const read = (number: string, command: string, reply: string[] | null, reads: string | null = '/commands/show/widget%20table', call = 'dut0.exec'): DeviceCall => ({ number, call, command, reads, reply });
const ROW = '192.0.2.7   5012 ->  w1   11(s)';

test('of a read-only command that was answered differently with nothing between that changes a device it is said which replies have what a check looks for', () => {
  const calls = [read('[3]', 'widget on', [], null), read('[4]', 'show widget table', ['name']), read('[5]', 'show widget table 100', ['name', ROW]), read('[6]', 'show widget table "age<=60"', ['name'])];
  const checks = [{ id: 'F1', text: 'w1', number: '[4]' }, { id: 'F2', text: '192.0.2.7 5012', number: '[4]' }, { id: 'F3', text: 'w2', number: '[6]' }, { id: 'F4', text: 'name', number: '[6]' }];
  assert.deepEqual(dividedReplies(calls, checks), [{ kind: 'computed', call: 'dut0.exec', command: 'show widget table', calls: calls.slice(1).map(({ number, command }) => ({ number, command })), checks: [{ ids: ['F1', 'F2'], in: ['[5]'] }] }], 'what stands in none or in all of them is told by each of them');
  // A check of a count asks for the text so many times: a reply that has it once more is none of those.
  const rows = [read('[4]', 'show widget table', [ROW]), read('[5]', 'show widget table', [ROW, ROW])];
  assert.deepEqual(dividedReplies(rows, [{ id: 'F1', text: 'w1', count: 2, number: '[4]' }])[0]!.checks, [{ ids: ['F1'], in: ['[5]'] }]);
  assert.deepEqual(dividedReplies(rows, [{ id: 'F1', text: 'w1', number: '[4]' }]), []);
});

test('a change of the device between two reads parts them, another device or partition is another read, a reply that is not known is not counted, and one known reply says nothing', () => {
  const change = read('[5]', 'widget off', [], null), checks = [{ id: 'F1', text: 'w1', number: '[6]' }];
  assert.deepEqual(dividedReplies([read('[4]', 'show widget table', [ROW]), change, read('[6]', 'show widget table', ['name'])], checks), []);
  assert.deepEqual(dividedReplies([read('[4]', 'show widget table', [ROW], undefined, 'dut1.exec'), read('[6]', 'show widget table', ['name'])], checks), []);
  assert.deepEqual(dividedReplies([read('[4]', 'show widget table', [ROW]), read('[6]', 'show widget table', null)], checks), []);
  const [found] = dividedReplies([read('[4]', 'show widget table', null), read('[6]', 'show widget table', ['name']), read('[7]', 'show widget table', [ROW]), read('[8]', 'show widget log', [ROW], '/commands/show/widget%20log')], checks);
  assert.deepEqual([found!.calls.map((one) => one.reply_not_known === true), found!.checks], [[true, false, false], [{ ids: ['F1'], in: ['[7]'] }]]);
  assert.deepEqual(dividedReplies([read('[4]', 'show widget table', [ROW]), read('[6]', 'show widget table', ['name'])], []), [], 'no failed check reads it');
});
