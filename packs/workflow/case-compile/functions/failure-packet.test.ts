import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFailurePacket, checkedCall, counterChanges, evidenceOf, factLines, failedChecksOfLog, outputNames, packetProblems, stepSeconds, type FailurePacketInput } from './failure-packet.ts';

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

const LOG_FILE = 'returns-1/job/cases/900001/log.txt';
const facts = (over: Partial<FailurePacketInput>): string => factLines(buildFailurePacket({ ...input(), ...over })).join('\n');

test('an output that came back without its beginning is known for the end of one', () => {
  const steps = '2026-01-01 00:00:03 #######   step22: 合成步骤\n2026-01-01 00:00:03 host1 executes command: true\n';
  const cut = (log: string, session = `\n${SESSION}`, over: Partial<FailurePacketInput> = {}, file = 'r/dut0.txt'): boolean[] => buildFailurePacket({ ...input(), log: { file: 'r/log.txt', text: log }, sessions: [{ file, text: session }], ...over }).excerpts.map((one) => one.cut === true);
  assert.deepEqual(cut(steps), [true, false], 'the log begins at step 22');
  assert.equal(cut('(35652 characters before this line are left out)\n\n' + steps)[0], true);
  assert.equal(cut('2026-01-01 00:00:01 ***   case discription    ***\n' + steps)[0], false);
  // The gateway alone kept the last 12,000 characters of a session and said nothing of it.
  assert.equal(cut(steps, 'line of a table\n'.repeat(740))[1], true);
  // It drops whole lines, so with long ones less than that is left. What is left then begins at the prompt of a later command, and no whole session does.
  const sent = { steps: [{ command: 'host1.shell: stty cols 4000' }, { command: 'dut0.exec: widget on', line: 'widget on' }], expects: [] };
  assert.equal(cut(steps, 'host1# printf part-7 >><internal-path>\nhost1# cat <internal-path>\ndone\n', { sent }, 'r/host1.txt')[1], true);
  // A session that has the first command of the plan is whole, whatever its length.
  assert.equal(cut(steps, 'Welcome to host1\nhost1# stty cols 4000\n' + 'line of a table\n'.repeat(700), { sent }, 'r/host1.txt')[1], false);
  assert.equal(cut(steps, 'WidgetOS# widget on\n' + 'line of a table\n'.repeat(700), { sent })[1], false);
});

test('the steps of a plan get the second at which the log has them begin, found by their descriptions and counted from the first one in it', () => {
  const at = (time: string, step: number, text: string): string => `2026-01-01 00:${time} #######   step${step}: ${text}\n2026-01-01 00:${time} host1 executes command: x`;
  const plan = ['起应答端', '等待', '读表', '等待', undefined, '读日志'], seconds = (...lines: string[]): Array<[number, number]> => [...stepSeconds(lines.join('\n'), plan)].sort((a, b) => a[0] - b[0]);
  assert.deepEqual(seconds(at('00:05', 2, '起应答端'), at('00:06', 3, '等待'), at('00:36', 4, '读表'), at('00:36', 6, '等待'), at('01:06', 7, '读日志'), '################# The failed check point num:   0   ####', at('09:00', 9, '读表')),
    [[0, 0], [1, 1], [2, 31], [3, 31], [5, 61]], 'the log counts the checks as steps, and its closing list has none');
  assert.deepEqual(seconds(at('00:36', 4, '读表'), at('00:36', 6, '等待'), at('01:06', 7, '读日志')), [[2, 0], [5, 30]], 'of two waits a cut log shows one, and does not say which');
  assert.deepEqual(seconds(at('00:36', 6, '等待'), at('00:36', 7, '读日志')), [], 'seconds that are all the same tell nothing');
});

test('a failed check says what it looked for as the plan has it; a text that had to be absent and a failure of the executor itself are kinds of their own', () => {
  const log = { file: LOG_FILE, text: ['#######   step2: 读头', '192.0.2.1 - sends command in enable: show widget table', '#### Fail Num 1: fail to find :status:[ \\t]+200 in: ', 'none', '#### Fail Num 2: successed to find w\\(2\\) in : ', 'w(2)',
    '#######   step4: 取格', '#### Fail Num 3: fail to find 取格：恰好取到一格 in: ', '取不到：选中0行', '################# The failed check point num:   4   ####', '#### Fail Num 1: fail to find: :status:[ \\t]+200', '#### Fail Num 4: fail to find: 会话：合成会话保持到最后'].join('\n') };
  const sent = { steps: [{ description: '读头', command: 'dut0.exec: show widget table' }, { description: '取格', command: 'dut0.cell' }], expects: [{ text: ':status: 200', after: 1 }, { text: 'w(2)', after: 1 }] };
  assert.deepEqual(buildFailurePacket({ ...input(), log, sent }).failed_checks.map((one) => [one.check, one.text]),
    [['expected_text_missing', ':status: 200'], ['unexpected_text_found', 'w(2)'], ['executor_check', '取格：恰好取到一格'], ['executor_check', '会话：合成会话保持到最后']]);
  assert.deepEqual(buildFailurePacket({ ...input(), log, sent }).failed_checks.map((one) => [one.lines, one.command]), [[[3, 11], 'dut0.exec: show widget table'], [[5], 'dut0.exec: show widget table'], [[8], 'dut0.cell'], [[12], null]]);
  // A check may ask for a text that the plan saved as it ran. The plan does not hold it, and it is no check of the executor.
  assert.equal(buildFailurePacket({ ...input(), log, sent: { ...sent, saved: true } }).failed_checks[2]!.check, 'expected_text_missing');
});

test('a verdict without a failed check says what it rests on, and a failed check is what any other rests on', () => {
  const basis = ['the device rejected or refused 1 command(s), listed below'], log = { file: LOG_FILE, text: '####### step 7: x\n################# The failed check point num:   0   ####' };
  assert.deepEqual([buildFailurePacket({ ...input(), log, basis }).verdict.basis, buildFailurePacket({ ...input(), basis }).verdict.basis], [basis, undefined]);
});

test('a failed check is one number however often the log writes it, and the count is the one the log declares', () => {
  const found = failedChecksOfLog(LOG);
  assert.deepEqual([found.checks.length, found.declared, found.checks[0]!.lines, found.checks[0]!.step, found.checks[0]!.check], [1, 1, [64, 155], 7, 'expected_text_missing']);
});

test('a packet gives the log and the sessions whole, an entry for every command, says what it could not establish, and stops holding when a file changes', () => {
  const packet = buildFailurePacket(input());
  assert.deepEqual(packetProblems(packet, read), []);
  assert.deepEqual(packet.excerpts.map((e) => [e.id, e.from_line, e.to_line, e.source.lines]), [['log', 1, 156, 156], ['widget_1', 1, 3, 3]]);
  assert.deepEqual([packet.checks.failed, packet.checks.declared_failed, packet.failed_checks[0]!.excerpt, packet.failed_checks[0]!.lines], [1, 1, 'log', [64, 155]]);
  assert.deepEqual(packet.unknown, ['"widget frobnicate" is not in the command tree this run locked']);
  assert.deepEqual(packet.commands.map((c) => c.path), ['/commands/show/widget/pool']);
  const many = buildFailurePacket({ ...input(), commands: Array.from({ length: 30 }, (_, n) => ({ command: 'cmd ' + n, path: '/commands/c' + n, text: 'entry ' + n })) });
  assert.equal(many.commands.length, 30, 'no entry is left out for the number of them');
  assert.ok(packetProblems(packet, (file) => (file.endsWith('log.txt') ? LOG + '\nappended' : read(file))).some((p) => p.includes('is not returns-1/job/cases/900001/log.txt as it is on disk')));
});

test('evidence is taken by its reference: lines of a device output, by its id or its path; nothing is refused for its length, and a reference that does not stand is answered with what it may name', () => {
  const packet = buildFailurePacket(input());
  assert.deepEqual(evidenceOf(packet, { excerpt: 'log', from_line: 62, to_line: 63 }), { text: 'pool p1 members 1\n  member 192.0.2.11 state down (health check failed)' });
  assert.deepEqual(evidenceOf(packet, { file: 'returns-1/job/cases/900001/widget_1.txt', from_line: 3, to_line: 3 }), { text: '  member 192.0.2.11 state down (health check failed)' });
  const all = evidenceOf(packet, { excerpt: 'log', from_line: 1, to_line: 156 });
  assert.ok('text' in all && all.text === LOG, 'the whole log may be named');
  const fitted = evidenceOf(packet, { excerpt: 'log', from_line: 1, to_line: 156 }, 40);
  assert.deepEqual(fitted, { text: 'line 1\nline 2\nline 3\nline 4\nline 5' }, 'whole lines from its start, as many as the note holds');
  assert.deepEqual(evidenceOf({ ...packet, excerpts: [{ ...packet.excerpts[1]!, text: 'ab\u001b[1mcdef\u0007\tg' }] }, { excerpt: 'widget_1', from_line: 1, to_line: 1 }), { text: '[1mcdef' }, 'the longest stretch free of control codes');
  const unknownId = evidenceOf(packet, { excerpt: 'widget_9', from_line: 1, to_line: 2 });
  assert.ok('problem' in unknownId && unknownId.problem.includes('"widget_9"') && unknownId.next.includes('log (returns-1/job/cases/900001/log.txt, lines 1-156)'));
  const outside = evidenceOf(packet, { excerpt: 'widget_1', from_line: 2, to_line: 5 });
  assert.ok('problem' in outside && outside.next === 'give from_line and to_line within 1-3');
  const otherFile = evidenceOf(packet, { file: 'cases/01/ready/01.json', from_line: 1, to_line: 1 });
  assert.ok('problem' in otherFile && otherFile.problem.includes('not a device output of this case'));
  assert.ok('problem' in evidenceOf(null, { excerpt: 'log', from_line: 1, to_line: 1 }));
});

test('an output file is called as the returns name it, and two of one name by their paths; a conclusion may name it by that, by its file name or by its path', () => {
  assert.deepEqual(outputNames(['r/log.txt', 'r/dut_192.0.2.1.txt', 'r/dut_192.0.2.2.txt', 'r/host1.txt']), ['log', 'dut_192.0.2.1', 'dut_192.0.2.2', 'host1']);
  assert.deepEqual(outputNames(['r/log.txt', 'r/a/host1.txt', 'r/b/host1.txt']), ['log', 'r/a/host1.txt', 'r/b/host1.txt']);
  const packet = buildFailurePacket(input()), at = { from_line: 3, to_line: 3 }, line = { text: '  member 192.0.2.11 state down (health check failed)' };
  for (const named of [{ excerpt: 'widget_1' }, { excerpt: 'widget_1.txt' }, { file: 'widget_1' }, { file: 'returns-1/job/cases/900001/widget_1.txt', excerpt: 'log' }]) assert.deepEqual(evidenceOf(packet, { ...named, ...at }), line, JSON.stringify(named));
  assert.ok('problem' in evidenceOf(packet, { file: 'returns-1/job/cases/900002/widget_1.txt', excerpt: 'widget_1', ...at }), 'the same file of another case');
});

test('a failed check names the call it reads by its number in the plan', () => {
  const log = { file: LOG_FILE, text: ['#######   step2: 读表', '192.0.2.1 - sends command in enable: show widget table', '#### Fail Num 1: fail to find w1 in : ', 'name', '#### Fail Num 2: fail to find w2 in : ', 'name', '#######   step5: 读日志', '192.0.2.1 - sends command in enable: show widget log', '#### Fail Num 3: fail to find w1 in : ', 'none'].join('\n') };
  const sent = { steps: [{ number: '[1]', description: '读表', command: 'dut0.exec: show widget table' }, { number: '[2]', description: '读日志', command: 'dut0.exec: show widget log' }], expects: [{ text: 'w1', after: 1 }, { text: 'w2', after: 1 }, { text: 'w1', after: 2 }] };
  assert.deepEqual(buildFailurePacket({ ...input(), log, sent }).failed_checks.map((one) => one.call), ['[1]', '[1]', '[2]']);
});

test('what the program computed on the failed checks is told: the lines of a script of the plan that print what is looked for, and the replies to one command that differ in it', () => {
  const log = { file: LOG_FILE, text: ['#######   step2: 读表', '192.0.2.1 - sends command in enable: show widget table', '#### Fail Num 1: fail to find w1 in : ', 'name', '#######   step3: 读脚本', 'host1 executes command: cat /tmp/probe.log', '#### Fail Num 2: fail to find RESULT OK 2 times in : ', '2026-01-01 00:00:01 CODE 0', '2026-01-01 00:00:01 RESULT BAD', '#######   step4: 读脚本二', 'host1 executes command: cat /tmp/other.log'].join('\n') };
  const sent = { steps: [{ number: '[1]', description: '起脚本', command: 'host1.shell: python3 /tmp/probe.py >/tmp/probe.log 2>&1 &' }, { number: '[2]', description: '读表', command: 'dut0.exec: show widget table' }, { number: '[4]', description: '读脚本', command: 'host1.shell: cat /tmp/probe.log' }], expects: [{ text: 'w1', after: 2 }, { text: 'RESULT OK', after: 3, count: 2 }] };
  const programs = [{ name: '/tmp/probe.py', text: 'code = take()\nprint("CODE %d" % code)\nif code == 7:\n    print("RESULT OK")\nelse:\n    print("RESULT BAD")\n' }];
  const call = (number: string, command: string, reply: string[]) => ({ number, call: 'dut0.exec', command, reads: '/commands/show/widget/table', reply }), device_calls = [call('[2]', 'show widget table', ['name']), { ...call('[3]', 'show widget table 100', ['name', 'w1  11(s)']), at: 7 }];
  const packet = buildFailurePacket({ ...input(), log, sent, programs, device_calls }), text = factLines(packet).join('\n') + '\n';
  assert.deepEqual([packet.script_lines!.map((one) => one.checks), packet.divided_replies!.map((one) => one.checks)], [[['F2']], [[{ ids: ['F1'], in: ['[3]'] }]]]);
  assert.match(text, /\n### Lines of a script of the plan [^\n]*\n[^\n]*\n- "RESULT OK 2 times": \/tmp\/probe\.py\n {5}1 {2}code = take\(\)\n {5}2 {2}print\("CODE %d" % code\) {3}-> CODE 0\n {5}3 {2}if code == 7:\n {5}4 {6}print\("RESULT OK"\)\n###/);
  assert.match(text, /\n### Replies to one read-only command [^\n]*\n[^\n]*\n- "w1": replies to dut0\.exec\n {10}\[2\]  has it not  show widget table\n {5}7 s  \[3\]  has it      show widget table 100\n###/);
  for (const heading of ['### Lines of a script', '### Replies to one']) assert.ok(!facts({}).includes(heading), 'nothing is said where there is nothing to say');
  assert.equal(facts({ batch: null }), '');
  // Of forty calls those are named that have it.
  const many = Array.from({ length: 40 }, (_, at) => ({ ...call(`[${at + 2}]`, 'show widget table', at === 7 ? ['w1'] : ['name']), at }));
  assert.match(facts({ log, sent, device_calls: many }), /\n- "w1": in 1 of the 40 known replies to dut0\.exec \(show widget table\): \[9\]\n/);
  // An analysis goes out without a fact that cannot be computed.
  assert.equal(buildFailurePacket({ ...input(), log, sent, programs: [{ name: '/tmp/probe.py', text: undefined as unknown as string }], device_calls }).script_lines, undefined);
});

test('neither fact is given for a check that the executor made itself, that compares two outputs or asks for a number, or that was given the reply to another command', () => {
  const log = { file: LOG_FILE, text: ['host1 executes command: python3 -m py_compile /tmp/probe.py', '#######   step2: 读脚本', 'host1 executes command: cat /tmp/probe-one.log', '#### Fail Num 1: fail to find RESULT OK in : ', 'python3 -m py_compile /tmp/probe.py', 'host1# ', '#######   step3: 读表', '192.0.2.1 - sends command in enable: show widget table', '#### Fail Num 2: fail to find 取格：恰好取到一格 in: ', '选中0行'].join('\n') };
  const sent = { steps: [{ number: '[1]', description: '读脚本', command: 'host1.shell: cat /tmp/probe-one.log' }, { number: '[2]', description: '读表', command: 'dut0.exec: show widget table' }], expects: [{ text: 'RESULT OK', after: 1 }] };
  const table = { call: 'dut0.exec', command: 'show widget table', reads: '/commands/show/widget/table' }, device_calls = [{ number: '[2]', ...table, reply: ['name'] }, { number: '[3]', ...table, reply: ['name', '取格：恰好取到一格', 'two outputs differ'] }];
  const packet = buildFailurePacket({ ...input(), log, sent, programs: [{ name: '/tmp/probe.py', text: 'open("/tmp/probe-one.log")\nprint("RESULT OK")' }], device_calls });
  assert.deepEqual([packet.failed_checks.map((one) => [one.check, one.late !== undefined]), packet.script_lines, packet.divided_replies], [[['expected_text_missing', true], ['executor_check', false]], undefined, undefined]);
  const compared = buildFailurePacket({ ...input(), log: { file: LOG_FILE, text: ['#######   step3: 读表', '192.0.2.1 - sends command in enable: show widget table', '#### Fail Num 1: two outputs differ', 'name'].join('\n') }, sent: { ...sent, saved: true }, device_calls });
  assert.deepEqual([compared.failed_checks.map((one) => [one.check, one.call]), compared.divided_replies], [[['other', '[2]']], undefined]);
  // The words for a check of a number are not what the executor searches: of them nothing is said, and of the text beside it that another check looks for the replies are told apart.
  const pattern = '4[0-9]\\(s\\)', numbered = buildFailurePacket({ ...input(), log: { file: LOG_FILE, text: ['#######   step3: 读表', '192.0.2.1 - sends command in enable: show widget table', `#### Fail Num 1: fail to find ${pattern} in : `, 'w1  11(s)', '#### Fail Num 2: fail to find w2 in : ', 'w1  11(s)'].join('\n') },
    sent: { ...sent, expects: [{ text: '(s)', after: 2, number: { says: 'a whole number from 40 to 49 directly before "(s)"', pattern } }, { text: 'w2', after: 2 }] }, device_calls: [{ number: '[2]', ...table, reply: ['w1  11(s)'] }, { number: '[3]', ...table, reply: ['w2  45(s)'] }] });
  assert.deepEqual([numbered.failed_checks.map((one) => one.text), numbered.divided_replies?.map((one) => one.checks)], [['a whole number from 40 to 49 directly before "(s)"', 'w2'], [[{ ids: ['F2'], in: ['[3]'] }]]]);
});

test('a check of a count is told from a text that is missing, and names the call it reads', () => {
  const log = ['####### step2: list', '192.0.2.1 - sends command in config: show gadget', '#### Fail Num 1: fail to find up\\(g\\) 3 times in : ', 'up(g)'].join('\n');
  const sent = { steps: [{ description: 'list', command: 'dut0.exec: show gadget' }], expects: [{ text: 'up(g)', after: 1, count: 3 }] };
  const packet = buildFailurePacket({ ...input(), log: { file: 'returns-1/job/cases/900001/log.txt', text: log }, sent });
  assert.deepEqual(packet.failed_checks.map((one) => [one.check, one.command, one.found]), [['expected_count_differs', 'dut0.exec: show gadget', { times: 1 }]]);
  // From the closing list alone nothing is counted, unless a session has the answer to that call.
  const closing = ['################# The failed check point num:   1   ####', '#### Fail Num 1: fail to find up\\(g\\) 3 times'].join('\n'), check = { text: 'up(g)', op: 'found_times', count: 3 };
  const found = (counted: FailurePacketInput['counted']): unknown => buildFailurePacket({ ...input(), log: { file: LOG_FILE, text: closing }, sent: { ...sent, steps: [{ ...sent.steps[0]!, number: '[1]' }] }, counted }).failed_checks[0]!.found;
  assert.deepEqual([found(undefined), found([{ number: '[2]', check, found: { times: 5 } }]), found([{ number: '[1]', check: { ...check, count: 4 }, found: { times: 5 } }])], Array(3).fill(undefined));
  assert.deepEqual(found([{ number: '[1]', check, found: { times: 2, cut: true } }]), { times: 2, cut: true });
});

test('a failed check names the call whose output the plan says it reads, by the description of its step or by its text, and none where neither settles it', () => {
  const sent = { steps: [{ description: '启动对端', command: 'host1.shell: run-peer' }, { description: '查询：读表', command: 'dut0.cli: show widget table' }, { description: '读对端日志', command: 'host1.shell: cat peer.log' }], expects: [{ text: 'peer  192.0.2.11', after: 2 }, { text: 'OK', after: 2 }, { text: 'OK', after: 3 }] };
  const log = ['#######   step2: 查询：读表', '192.0.2.1 - sends command in config: show widget table', '#### Fail Num 1: fail to find OK in: ', 'host1 executes command: cat peer.log', '#######   step3: 读对端日志', '#### Fail Num 2: fail to find OK in: ',
    '################# The failed check point num:   4   ####', '#### Fail Num 1: fail to find: OK', '#### Fail Num 2: fail to find: OK', '#### Fail Num 3: fail to find: peer[ \\t]+192\\.0\\.2\\.11', '#### Fail Num 4: fail to find: OK'].join('\n');
  const calls = failedChecksOfLog(log).checks.map((c) => checkedCall(c, sent));
  assert.deepEqual(calls, ['dut0.cli: show widget table', 'host1.shell: cat peer.log', 'dut0.cli: show widget table', null]);
  assert.match(facts({ log: { file: LOG_FILE, text: log }, sent, batch: { of: 3, failed: 2, same_check: ['900002'] } }), /2 of the other 3 of this batch did not pass either\. The same check of the same command failed in: 900002\./);
});

test('numbers that changed between two answers to one command are listed, summed over their columns; a row that repeats in an answer is not compared', () => {
  const session = { file: 'dut0.txt', text: ['DUT# show widget errors', 'bad_frames   :   1   2', 'refused : 4', 'dup 1', 'dup 2', 'DUT# show widget table', 'x 1', 'DUT# show widget errors', 'bad_frames   :   1   5', 'refused : 4', 'dup 1', 'dup 9', 'DUT# '].join('\n') };
  assert.deepEqual(counterChanges([session], ['dut0']), [{ kind: 'computed', session: 'dut0', command: 'show widget errors', rows: [{ name: 'bad_frames', from: 3, to: 6 }] }]);
  assert.deepEqual(counterChanges([{ file: 'x', text: 'DUT# show a\nn 1\nDUT# ' }], ['x']), []);
  const logs = 'host1# cat <internal-path>\nanswers 3\nhost1# cat <internal-path>\nanswers 48\nhost1# ';
  assert.deepEqual(counterChanges([{ file: 'host1.txt', text: logs }], ['host1']), [], 'the files of two commands whose paths are hidden are no two answers to one');
  const host = 'root@host1:/srv/a# ', call = (n: number) => `${host}python3 /tmp/circle-py-1a2b3c4d/py run ${n}-0a0b0c0${n} 30 count.py 80`;
  assert.deepEqual(counterChanges([{ file: 'host1.txt', text: [call(1), 'responses 1', '[count.py exit 0, call 1-0a0b0c01]', call(2), 'responses 5', host].join('\n') }], ['host1']), [{ kind: 'computed', session: 'host1', command: 'count.py 80', rows: [{ name: 'responses', from: 1, to: 5 }] }], 'a script run twice is one command, whatever number the runner gives each call');
});

test('lines are counted as the client reads the file, a lone carriage return ends one, and the passage keeps the line ends it has on the device', () => {
  const session = 'host1# \r<h/run.py\r\nTraceback:\r\r\n  bad indent\r\nhost1# ';
  const packet = buildFailurePacket({ ...input(), sessions: [{ file: 'returns-1/job/cases/900001/host1.txt', text: session }] });
  const host = packet.excerpts.find((e) => e.id === 'host1')!;
  assert.deepEqual([host.source.lines, host.to_line], [6, 6]);
  const taken = evidenceOf(packet, { excerpt: 'host1', from_line: 3, to_line: 5 });
  assert.ok('text' in taken && taken.text === 'Traceback:\r\r\n  bad indent' && session.includes(taken.text), JSON.stringify(taken));
  assert.deepEqual(evidenceOf(packet, { excerpt: 'host1', from_line: 6, to_line: 6 }), { text: 'host1# ' });
});

test('a check that was given the reply to an earlier command of its host says so, and one that read its own does not', () => {
  const log = ['#######   step1: a', 'host1 executes command: python3 -m py_compile /tmp/c1.py', '#######   step2: b', 'host1 executes command: cat /tmp/client-one.log', '#### Fail Num 1: fail to find DONE in: ', '2026-01-01 00:00:01 ', '2026-01-01 00:00:01 python3 -m py_compile /tmp/c1.py', '2026-01-01 00:00:01 host1# ',
    '#######   step3: c', 'host1 executes command: grep -c x /tmp/client-one.log', '#### Fail Num 2: fail to find 5 in: ', 'grep -c x /tmp/client-one.log', '3', '################# The failed check point num:   2   ####', '#### Fail Num 1: fail to find: DONE'].join('\n');
  assert.deepEqual(failedChecksOfLog(log).checks.map((c) => c.late), ['python3 -m py_compile /tmp/c1.py', undefined]);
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
