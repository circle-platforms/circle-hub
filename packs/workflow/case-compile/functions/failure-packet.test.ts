import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFailurePacket, checkedCall, counterChanges, evidenceOf, failedChecksOfLog, packetProblems, renderFailurePacket, type FailurePacketInput } from './failure-packet.ts';

// A synthetic runner log in the shape the real ones have: a failed check is written where it happened and again in the closing list.
const LOG = [
  ...Array.from({ length: 60 }, (_, n) => 'line ' + (n + 1)),
  '####### step 7: widget show pool p1',
  'pool p1 members 1',
  '  member 192.0.2.11 state down (health check failed)',
  '#### Fail Num 1: fail to find: member 192.0.2.11 state up',
  ...Array.from({ length: 90 }, (_, n) => 'later ' + (n + 1)),
  '#### Fail Num 1: fail to find member 192.0.2.11 state up in:',
  '################# The failed check point num:   1   ####',
].join('\n');
const SESSION = ['WidgetOS# show widget pool p1', 'pool p1 members 1', '  member 192.0.2.11 state down (health check failed)'].join('\n');
const input = (): FailurePacketInput => ({
  pack: 'case-compile@test', autoid: '900001', round: 1, verificationRun: 'run_synthetic', job: 'job-1', verdict: 'fail',
  log: { file: 'returns-1/job/cases/900001/log.txt', text: LOG }, sessions: [{ file: 'returns-1/job/cases/900001/widget_1.txt', text: SESSION }],
  rejected: [], plan: { file: 'cases/01/ready/01.json', text: '{"slots":{}}', summary: 'block verify-pool: show widget pool p1' },
  commands: [{ command: 'show widget pool', path: '/commands/show/widget/pool', text: 'show widget pool <name>' }, { command: 'widget frobnicate', path: null, text: '' }],
  batch: { of: 23, failed: 3 }, rounds: [],
});
const files = new Map([[input().log!.file, LOG], [input().sessions[0]!.file, SESSION], ['cases/01/ready/01.json', '{"slots":{}}']]);
const read = (file: string): string | null => files.get(file) ?? null;

test('a log that came back without its beginning is not said to be whole', () => {
  const steps = '2026-01-01 00:00:03 #######   step22: 合成步骤\n2026-01-01 00:00:03 host1 executes command: true\n';
  const said = (text: string) => buildFailurePacket({ ...input(), log: { file: 'returns-1/job/cases/900001/log.txt', text } }).unknown.filter((line) => line.startsWith('E1 is the end'));
  assert.deepEqual(said(steps), ['E1 is the end of a longer file and begins at step 22: what stood before was not returned']);
  assert.equal(said('(35652 characters before this line are left out)\n\n' + steps).length, 1);
  assert.deepEqual(said('2026-01-01 00:00:01 ***   case discription    ***\n' + steps), []);
  assert.doesNotMatch(renderFailurePacket(buildFailurePacket(input())), /are given whole/);
});

test('a failed check is one number however often the log writes it, and the count is the one the log declares', () => {
  const found = failedChecksOfLog(LOG);
  assert.deepEqual([found.checks.length, found.declared, found.checks[0]!.lines, found.checks[0]!.step, found.checks[0]!.check], [1, 1, [64, 155], 7, 'expected_text_missing']);
});

test('a packet gives the log and the sessions whole, an entry for every command, says what it could not establish, and stops holding when a file changes', () => {
  const packet = buildFailurePacket(input());
  assert.deepEqual(packetProblems(packet, read), []);
  assert.deepEqual(packet.excerpts.map((e) => [e.id, e.from_line, e.to_line, e.source.lines]), [['E1', 1, 156, 156], ['S1', 1, 3, 3]]);
  assert.deepEqual([packet.checks.failed, packet.checks.declared_failed, packet.failed_checks[0]!.excerpt, packet.failed_checks[0]!.lines], [1, 1, 'E1', [64, 155]]);
  assert.deepEqual(packet.unknown, ['"widget frobnicate" is not in the command tree this run locked']);
  assert.deepEqual(packet.commands.map((c) => c.path), ['/commands/show/widget/pool']);
  const many = buildFailurePacket({ ...input(), commands: Array.from({ length: 30 }, (_, n) => ({ command: 'cmd ' + n, path: '/commands/c' + n, text: 'entry ' + n })) });
  assert.equal(many.commands.length, 30, 'no entry is left out for the number of them');
  const text = renderFailurePacket(packet);
  assert.ok(text.includes('E1 (returns-1/job/cases/900001/log.txt, 156 lines):') && text.includes('   63    member 192.0.2.11 state down (health check failed)'));
  assert.ok(packetProblems(packet, (file) => (file.endsWith('log.txt') ? LOG + '\nappended' : read(file))).some((p) => p.includes('is not returns-1/job/cases/900001/log.txt as it is on disk')));
});

test('evidence is taken by its reference: lines of a device output, by its id or its path; nothing is refused for its length, and a reference that does not stand is answered with what it may name', () => {
  const packet = buildFailurePacket(input());
  assert.deepEqual(evidenceOf(packet, { excerpt: 'E1', from_line: 62, to_line: 63 }), { text: 'pool p1 members 1\n  member 192.0.2.11 state down (health check failed)' });
  assert.deepEqual(evidenceOf(packet, { file: 'returns-1/job/cases/900001/widget_1.txt', from_line: 3, to_line: 3 }), { text: '  member 192.0.2.11 state down (health check failed)' });
  const all = evidenceOf(packet, { excerpt: 'E1', from_line: 1, to_line: 156 });
  assert.ok('text' in all && all.text === LOG, 'the whole log may be named');
  const fitted = evidenceOf(packet, { excerpt: 'E1', from_line: 1, to_line: 156 }, 40);
  assert.deepEqual(fitted, { text: 'line 1\nline 2\nline 3\nline 4\nline 5' }, 'whole lines from its start, as many as the note holds');
  assert.deepEqual(evidenceOf({ ...packet, excerpts: [{ ...packet.excerpts[1]!, text: 'ab\u001b[1mcdef\u0007\tg' }] }, { excerpt: 'S1', from_line: 1, to_line: 1 }), { text: '[1mcdef' }, 'the longest stretch free of control codes');
  const unknownId = evidenceOf(packet, { excerpt: 'E9', from_line: 1, to_line: 2 });
  assert.ok('problem' in unknownId && unknownId.problem.includes('"E9"') && unknownId.next.includes('E1 (returns-1/job/cases/900001/log.txt, lines 1-156)'));
  const outside = evidenceOf(packet, { excerpt: 'S1', from_line: 2, to_line: 5 });
  assert.ok('problem' in outside && outside.next === 'give from_line and to_line within 1-3');
  const otherFile = evidenceOf(packet, { file: 'cases/01/ready/01.json', from_line: 1, to_line: 1 });
  assert.ok('problem' in otherFile && otherFile.problem.includes('not a device output of this case'));
  assert.ok('problem' in evidenceOf(null, { excerpt: 'E1', from_line: 1, to_line: 1 }));
});

test('a check of a count is told from a text that is missing, and names the call it reads', () => {
  const log = ['####### step2: list', '192.0.2.1 - sends command in config: show gadget', '#### Fail Num 1: fail to find up\\(g\\) 3 times in : ', 'up(g)'].join('\n');
  const sent = { steps: [{ description: 'list', command: 'dut0.exec: show gadget' }], expects: [{ text: 'up(g)', after: 1, count: 3 }] };
  const packet = buildFailurePacket({ ...input(), log: { file: 'returns-1/job/cases/900001/log.txt', text: log }, sent });
  assert.deepEqual(packet.failed_checks.map((one) => [one.check, one.command]), [['expected_count_differs', 'dut0.exec: show gadget']]);
});

test('a failed check names the call whose output the plan says it reads, by the description of its step or by its text, and none where neither settles it', () => {
  const sent = { steps: [{ description: '启动对端', command: 'host1.shell: run-peer' }, { description: '查询：读表', command: 'dut0.cli: show widget table' }, { description: '读对端日志', command: 'host1.shell: cat peer.log' }], expects: [{ text: 'peer  192.0.2.11', after: 2 }, { text: 'OK', after: 2 }, { text: 'OK', after: 3 }] };
  const log = ['#######   step2: 查询：读表', '192.0.2.1 - sends command in config: show widget table', '#### Fail Num 1: fail to find OK in: ', 'host1 executes command: cat peer.log', '#######   step3: 读对端日志', '#### Fail Num 2: fail to find OK in: ',
    '################# The failed check point num:   4   ####', '#### Fail Num 1: fail to find: OK', '#### Fail Num 2: fail to find: OK', '#### Fail Num 3: fail to find: peer[ \\t]+192\\.0\\.2\\.11', '#### Fail Num 4: fail to find: OK'].join('\n');
  const calls = failedChecksOfLog(log).checks.map((c) => checkedCall(c, sent));
  assert.deepEqual(calls, ['dut0.cli: show widget table', 'host1.shell: cat peer.log', 'dut0.cli: show widget table', null]);
  const packet = buildFailurePacket({ ...input(), log: { file: 'returns-1/job/cases/900001/log.txt', text: log }, sent, batch: { of: 3, failed: 2, same_check: ['900002'] } });
  const text = renderFailurePacket(packet);
  assert.ok(text.includes('reads the output of: host1.shell: cat peer.log') && text.includes('which command it reads is not established') && text.includes('900002'));
});

test('numbers that changed between two answers to one command are listed, summed over their columns; a row that repeats in an answer is not compared', () => {
  const session = { file: 'dut0.txt', text: ['DUT# show widget errors', 'bad_frames   :   1   2', 'refused : 4', 'dup 1', 'dup 2', 'DUT# show widget table', 'x 1', 'DUT# show widget errors', 'bad_frames   :   1   5', 'refused : 4', 'dup 1', 'dup 9', 'DUT# '].join('\n') };
  assert.deepEqual(counterChanges([session]), [{ kind: 'computed', session: 'S1', command: 'show widget errors', rows: [{ name: 'bad_frames', from: 3, to: 6 }] }]);
  assert.deepEqual(counterChanges([{ file: 'x', text: 'DUT# show a\nn 1\nDUT# ' }]), []);
  const host = 'root@host1:/srv/a# ', call = (n: number) => `${host}python3 /tmp/circle-py-1a2b3c4d/py run ${n}-0a0b0c0${n} 30 count.py 80`;
  assert.deepEqual(counterChanges([{ file: 'host1.txt', text: [call(1), 'responses 1', '[count.py exit 0, call 1-0a0b0c01]', call(2), 'responses 5', host].join('\n') }]), [{ kind: 'computed', session: 'S1', command: 'count.py 80', rows: [{ name: 'responses', from: 1, to: 5 }] }], 'a script run twice is one command, whatever number the runner gives each call');
});

test('lines are counted as the client reads the file, a lone carriage return ends one, and the passage keeps the line ends it has on the device', () => {
  const session = 'host1# \r<h/run.py\r\nTraceback:\r\r\n  bad indent\r\nhost1# ';
  const packet = buildFailurePacket({ ...input(), sessions: [{ file: 'returns-1/job/cases/900001/host1.txt', text: session }] });
  const s1 = packet.excerpts.find((e) => e.id === 'S1')!;
  assert.deepEqual([s1.source.lines, s1.to_line], [6, 6]);
  assert.ok(renderFailurePacket(packet).includes('    1  host1# \n    2  <h/run.py\n    3  Traceback:\n    4  \n    5    bad indent\n    6  host1# '));
  const taken = evidenceOf(packet, { excerpt: 'S1', from_line: 3, to_line: 5 });
  assert.ok('text' in taken && taken.text === 'Traceback:\r\r\n  bad indent' && session.includes(taken.text), JSON.stringify(taken));
  assert.deepEqual(evidenceOf(packet, { excerpt: 'S1', from_line: 6, to_line: 6 }), { text: 'host1# ' });
});

test('a check that was given the reply to an earlier command of its host says so, and one that read its own does not', () => {
  const log = ['#######   step1: a', 'host1 executes command: python3 -m py_compile /tmp/c1.py', '#######   step2: b', 'host1 executes command: cat /tmp/client-one.log', '#### Fail Num 1: fail to find DONE in: ', '2026-01-01 00:00:01 ', '2026-01-01 00:00:01 python3 -m py_compile /tmp/c1.py', '2026-01-01 00:00:01 host1# ',
    '#######   step3: c', 'host1 executes command: grep -c x /tmp/client-one.log', '#### Fail Num 2: fail to find 5 in: ', 'grep -c x /tmp/client-one.log', '3', '################# The failed check point num:   2   ####', '#### Fail Num 1: fail to find: DONE'].join('\n');
  assert.deepEqual(failedChecksOfLog(log).checks.map((c) => c.late), ['python3 -m py_compile /tmp/c1.py', undefined]);
  assert.match(renderFailurePacket(buildFailurePacket({ ...input(), log: { file: 'returns-1/job/cases/900001/log.txt', text: log } })), /reply to an earlier command of this host: python3 -m py_compile[\s\S]*says nothing of the device/);
});

test('what a check reads names the host: two hosts that run one script are told apart, by the plan and, without a plan, by the log', () => {
  const PY = 'python3 /tmp/circle-py-1a2b3c4d/py';
  const log = ['#######   step2: 读第一台', `host1 executes command: ${PY} show 1-9c12ab34 0 answer.py`, '#### Fail Num 1: fail to find GOT 5 in : ', 'GOT 4', '#######   step3: 读第二台', `host2 executes command: ${PY} show 1-77ab12cd 0 answer.py`, '#### Fail Num 2: fail to find GOT 5 in : ', 'GOT 0',
    '#######   step4: 读表', '192.0.2.1 - sends command in enable: show widget table', '#### Fail Num 3: fail to find w1 in : ', '################# The failed check point num:   3   ####'].join('\n');
  const read = (sent: FailurePacketInput['sent']) => buildFailurePacket({ ...input(), log: { file: 'returns-1/job/cases/900001/log.txt', text: log }, sent }).failed_checks.map((check) => check.command);
  assert.deepEqual(read(null), ['host1: answer.py', 'host2: answer.py', '192.0.2.1: show widget table']);
  const steps = [{ description: '读第一台', command: 'bench.printed on host1: answer.py' }, { description: '读第二台', command: 'bench.printed on host2: answer.py' }];
  assert.deepEqual(read({ steps, expects: [{ text: 'GOT 5', after: 1 }, { text: 'GOT 5', after: 2 }] }).slice(0, 2), ['bench.printed on host1: answer.py', 'bench.printed on host2: answer.py']);
});

test('the packed text of a file a plan sends is not printed in the packet, which says so; its lines keep their numbers, and evidence is still the device\'s own words', () => {
  const sent = `host1# printf %s ${'QUJD'.repeat(500)} >/tmp/a.py.b64`, session = { file: 'returns-1/job/cases/900001/host1.txt', text: [sent, 'host1# cat /tmp/a.log', 'GOT 5', 'host1# '].join('\n') };
  const packet = buildFailurePacket({ ...input(), sessions: [session] }), text = renderFailurePacket(packet);
  assert.ok(!text.includes('QUJDQUJD') && /    1  host1# printf %s .*2000 characters.*>\/tmp\/a\.py\.b64\n    2  host1# cat \/tmp\/a\.log\n    3  GOT 5/.test(text), text.slice(-1500));
  assert.ok(/packed text of files/.test(text) && !/packed text of files/.test(renderFailurePacket(buildFailurePacket(input()))));
  assert.deepEqual(evidenceOf(packet, { excerpt: 'S1', from_line: 1, to_line: 1 }), { text: sent });
});
