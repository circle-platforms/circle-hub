import assert from 'node:assert/strict';
import { test } from 'node:test';
import NOTES from '../tables/plan-ir-notes.json' with { type: 'json' };
import { searchPattern } from './block-runtime.ts';
import { asWritten, earlierRoundLines, lastRoundLines } from './last-round.ts';
import { HOST_WIDTH_LINE } from './generated/skills/command-tools/plan-lowering/host-file.ts';
import { parsePriorPlanSnapshot, PRINTED_NOTHING_MSG, type PriorRoundRecord } from './rework-history.ts';

type Rows = Record<string, any>;
const step = (index: number, object: string, method: string, commandText: string, more: Rows = {}) => ({ index, object, method, args: [commandText], commandText, summary: '', ...more });
const reply = (stepIndex: number, commandText: string, excerpt: string) => ({ stepIndex, label: `Step ${stepIndex}`, stepSummary: '', commandText, source: 'plan_step', found: true, excerpt: `prompt# ${commandText}${excerpt ? `\n${excerpt}` : ''}` });
const at = (seconds: number, n: number): string => `2026-01-02 10:00:${String(seconds).padStart(2, '0')} #######   step${n}: 说明`;
const evidence = (more: Rows): Rows => ({ round: 2, verdict: 'fail', syntaxRejected: [], executionRefused: [], stepExcerpts: [], anomalyLines: [], sessionFiles: {}, logFile: 'returns-1/j/cases/c1/log.txt', ...more });
const record = (plan: Rows, device: Rows, more: Rows = {}): PriorRoundRecord => ({ round: 2, planSource: 'rework-2/prior-plans/01.json', plan: { isBlocks: false, steps: [], blocks: [], expects: [], ...plan }, deviceEvidence: evidence(device), gateRefusals: [], errorSignatures: [], ...more }) as unknown as PriorRoundRecord;

const TABLE = 'name   hits\n-----------\nw1     3\npool   up';
const steps = [step(1, 'host1', 'cmd', HOST_WIDTH_LINE), step(2, 'host1', 'cmd', 'printf %s QUJD > /tmp/a.py.b64', { sends: { path: '/tmp/a.py', part: true } }), step(3, 'host1', 'cmd', 'printf %s REVG >> /tmp/a.py.b64', { sends: { path: '/tmp/a.py' } }),
  step(4, 'SEAT_0', 'cmd_enable', 'show widget'), step(5, 'time', 'sleep', '', { args: ['9'] }), step(6, 'SEAT_0', 'cmd_enable', 'show widget'), step(7, 'SEAT_0', 'cmd_config', 'no widget', { cleanup: true })];

test('the last run stands step by step under the numbers of the writer\'s own file, each with its second and what came back, and a repeated answer by what differs', () => {
  const log = [at(1, 2), at(1, 3), at(2, 4), at(2, 5), '2026-01-02 10:00:02 #### Success Num 1: successed to find pool[ \\t]+up in : ', at(3, 7), at(12, 8), '2026-01-02 10:00:12 #### Fail Num 1: fail to find hits[ \\t]+9 in: ', at(13, 10)].join('\n');
  const lines = lastRoundLines({ log, record: record({ steps, expects: [{ index: 1, text: 'pool up', after: 4, summary: '' }, { index: 2, text: 'hits 9', after: 6, summary: '' }] }, { stepExcerpts: [reply(4, 'show widget', TABLE), reply(6, 'show widget', TABLE.replace('w1     3', 'w1     4'))] }) });
  assert.equal(lines.join('\n'), [
    '## The last run (round 2): fail', 'Checks that failed:', '- step 4, "hits 9"', '',
    'What was sent, and what came back without the echo of the command. A step has the number it has in your file; the steps that the program added are left out. The seconds count from the first step.',
    '1  1 s  host1.cmd: file /tmp/a.py', '2  1 s  SEAT_0.cmd_enable: show widget', '    | name   hits', '    | -----------', '    | w1     3', '    | pool   up', '    check "pool up": held', '3  2 s  wait',
    '4  11 s  SEAT_0.cmd_enable: show widget', '    | as at step 2, but for', '    | w1     4', '    check "hits 9": FAILED', 'At the end the program undid the configuration: no widget', 'Whole files: returns-1/j/cases/c1/log.txt.'].join('\n'));
});

// The first case of a workbook has the steps of the executor's own preparation before it, with numbers from 9000. All of its steps stood without a second (2026-12-26).
test('the steps that the executor runs ahead of a case take none of its own the second that it began at', () => {
  const plan = { steps: [step(1, 'SEAT_0', 'cmd_enable', 'show widget'), step(2, 'SEAT_0', 'cmd_enable', 'show pool')] }, log = [at(1, 9000), at(2, 9001), at(5, 2), at(9, 3)].join('\n');
  assert.deepEqual(lastRoundLines({ log, record: record(plan, {}) }).filter((line) => /^\d /.test(line)), ['1  0 s  SEAT_0.cmd_enable: show widget', '2  4 s  SEAT_0.cmd_enable: show pool']);
});

test('a repeated answer that lost a row stands there whole and is not told as the one before', () => {
  const lines = lastRoundLines({ log: null, record: record({ steps }, { stepExcerpts: [reply(4, 'show widget', TABLE), reply(6, 'show widget', TABLE.replace('\nw1     3', ''))] }) });
  assert.deepEqual(lines.slice(lines.findIndex((line) => line.startsWith('4  ')), -2), ['4  SEAT_0.cmd_enable: show widget', '    | name   hits', '    | -----------', '    | pool   up']);
});

test('a check that the log has no result for is not said to have held, and of a log without a step its end is given', () => {
  const rows = [step(1, 'SEAT_0', 'cmd_enable', 'show widget'), step(2, 'SEAT_0', 'cmd_enable', 'show version'), step(3, 'SEAT_0', 'cmd_enable', 'show pool')], expects = ['w1', '9.9', 'up'].map((text, i) => ({ index: i + 1, text, after: i + 1, summary: '' }));
  const results = (log: string): string[] => lastRoundLines({ log, record: record({ steps: rows, expects }, {}) }).filter((line) => line.includes('check "'));
  const broken = '2026-01-02 10:00:01 #### Success Num 1: successed to find w1 in : \n2026-01-02 10:00:02 #### Fail Num 1: fail to find 9.9 in: \n';
  assert.deepEqual(results(broken + 'the session was closed'), ['    check "w1": held', '    check "9.9": FAILED', '    check "up": not known'], 'it broke off before the last check');
  // What the executor looks at of itself is no check of the plan: until 3.55.0 one such failure made all that had passed "not known", 13 checks of 182 in the logs of one run.
  assert.deepEqual(results(broken + '2026-01-02 10:00:03 #### Fail Num 2: fail to find 脚本正常结束 in: \n'), ['    check "w1": held', '    check "9.9": FAILED', '    check "up": not known']);
  assert.deepEqual(results(broken + '2026-01-02 10:00:03 #### Success Num 2: successed to find up in : '), ['    check "w1": held', '    check "9.9": FAILED', '    check "up": held']);
  // A log that came back without its beginning has the results in the list at its end, where a text that was rightly not there reads "fail to find".
  const cut = '#### Fail Num 1: fail to find: 9.9\n#### Fail Num 2: fail to find: 脚本正常结束\n#### Success Num 1: successed to find: w1\n#### Success Num 2: fail to find: up\n';
  assert.deepEqual(lastRoundLines({ log: '################# The failed check point num:   2   ####\n' + cut, record: record({ steps: rows, expects: expects.map((one) => (one.text === 'up' ? { ...one, op: 'not_found' } : one)) }, {}) }).filter((line) => line.includes('check ')).slice(-3), ['    check "w1": held', '    check "9.9": FAILED', '    check absence of "up": held']);
  const lines = lastRoundLines({ log: 'connecting to the seat\nTimeoutError: no prompt within 60 s\n', record: record({ steps: rows, expects }, {}) });
  assert.deepEqual(lines.slice(-4), ['No step can be told apart in returns-1/j/cases/c1/log.txt. It ends with:', '    | connecting to the seat', '    | TimeoutError: no prompt within 60 s', 'Whole files: returns-1/j/cases/c1/log.txt.']);
});

test('one text that is checked at two steps is said to have failed at the step whose number the runner gives', () => {
  const twice = [step(1, 'SEAT_0', 'cmd_enable', 'show widget'), step(2, 'SEAT_0', 'cmd_enable', 'show widget "name=w1"')], expects = [{ index: 1, text: 'w1', after: 1, summary: '' }, { index: 2, text: 'w1', after: 2, summary: '' }];
  const log = [at(1, 2), '2026-01-02 10:00:01 #### Success Num 1: successed to find w1 in: ', at(2, 4), '2026-01-02 10:00:02 #### Fail Num 1: fail to find w1 in: '].join('\n'), run = record({ steps: twice, expects }, {});
  assert.deepEqual(lastRoundLines({ log, record: run }).filter((line) => /^- step|check "w1"/.test(line)), ['- step 2, "w1"', '    check "w1": held', '    check "w1": FAILED']);
  assert.match(earlierRoundLines([run], [log])[1]!, /^- Round 2: fail; not found after `show widget "name=w1"`: "w1" \[/, 'an earlier round names the command too');
  assert.match(earlierRoundLines([record({ steps: twice, expects: [{ ...expects[1], op: 'not_found' }] }, {})], ['2026-01-02 10:00:02 #### Fail Num 1: successed to find w1 in: '])[1]!, /; not absent after `show widget "name=w1"`: "w1"/);
});

test('a check of the number beside a text that failed is said so at its step and in words, for the log prints the pattern of it', () => {
  const age = { op: 'number_before', min: 45, max: 60 }, call = { object: 'SEAT_0', method: 'cmd_enable', args: ['show widget'], keywords: {} }, quote = { reference: 'src:x', text: '时长正确' }, log = (what: string): string => `${at(1, 2)}\n2026-01-02 10:00:02 #### ${what} in: `;
  const missed = log(`Fail Num 1: fail to find ${searchPattern({ text: '(s)', operator: age.op, min: 45, max: 60 })}`), held = log(`Success Num 1: successed to find ${searchPattern({ text: '(s)', operator: age.op, min: 45, max: 60 })}`);
  for (const data of [{ steps: [call], expects: [{ ...age, text: '(s)', after: 1, quote }] }, { blocks: [{ id: 'look', kind: 'OBSERVE_ASSERT', call, assertions: [{ ...age, literal: '(s)', quote }] }] }]) {
    const run = record(parsePriorPlanSnapshot({ item: 'c1', handling: 'handled', slots: { plan: [{ text: 'x', data }] } }, new Set(['c1'])) as unknown as Rows, {}), name = 'blocks' in data ? 'look' : '1', says = (text: string): string[] => lastRoundLines({ log: text, record: run }).filter((line) => /^- |^    check /.test(line));
    assert.deepEqual(says(missed), [`- step ${name}, a number from 45 to 60 directly before "(s)"`, '    check a number from 45 to 60 directly before "(s)": FAILED']);
    assert.deepEqual(says(held), ['    check a number from 45 to 60 directly before "(s)": held']);
    assert.match(earlierRoundLines([run], [missed])[1]!, /^- Round 2: fail; not found after `show widget`: a number from 45 to 60 directly before "\(s\)" \[/);
    assert.match(earlierRoundLines([{ ...run, errorSignatures: [`runner_fail:${missed.split('\n')[1]!.trim()}`] }])[1]!, /^- Round 2: fail; not found: a number from 45 to 60 directly before "\(s\)" \[/);
  }
});

test('a check that counts is told with the number it asked for and the one that stood in the output: by what the log prints under it, or where the log lacks that by the answer in the session', () => {
  const rows = (count: number): string[] => Array.from({ length: count }, (_, n) => `198.51.100.${n} 80(w1)`), counts = (count: number, more: Rows = {}): Rows => ({ index: 1, text: '(w1)', op: 'found_times', count, after: 1, summary: '', ...more });
  const list = step(1, 'SEAT_0', 'cmd_enable', 'show widget'), under = (lines: string[], count: number): string => [at(1, 2), ...[`#### Fail Num 1: fail to find \\(w1\\) ${count} times in: `, ...lines].map((line) => `2026-01-02 10:00:01 ${line}`), '################# The failed check point num:   1   ####', `#### Fail Num 1: fail to find \\(w1\\) ${count} times`].join('\n');
  const says = (log: string, checks: Rows[], device: Rows = {}): string[] => lastRoundLines({ log, record: record({ steps: [list], expects: checks }, device) }).filter((line) => /^- |^    check /.test(line));
  assert.deepEqual(says(under(['show widget', ...rows(99), 'demo#'], 100), [counts(100)]), ['- step 1, "(w1)" 100 times: the output has it 99 times', '    check "(w1)" 100 times: FAILED']);
  // The log came back without the step: the session has the answer, and what is counted there is in the evidence.
  const closing = under([], 100).split('\n').slice(2).join('\n'), known = { counted: [{ expect: 1, times: 98 }] };
  assert.deepEqual(says(closing, [counts(100)], known)[0], '- step 1, "(w1)" 100 times: the output has it 98 times');
  assert.deepEqual(says(under(['show widget', ...rows(99), 'demo#'], 100), [counts(100)], known)[0], '- step 1, "(w1)" 100 times: the output has it 99 times', 'the log has what the check was given');
  assert.deepEqual(says(closing, [counts(100)]), ['- step 1, "(w1)" 100 times', '    check "(w1)" 100 times: FAILED'], 'nothing where nothing is known');
  // A check that finds the same text at the same step is another one.
  assert.deepEqual(says(under(['show widget', ...rows(3), 'demo#'], 1), [{ ...counts(0), op: 'found', count: undefined }, counts(1, { index: 2 })]), ['- step 1, "(w1)" 1 time: the output has it 3 times', '    check "(w1)": not known', '    check "(w1)" 1 time: FAILED']);
  const run = record({ steps: [list], expects: [counts(100)] }, {});
  assert.match(earlierRoundLines([run], [under(['show widget', ...rows(99), 'demo#'], 100)])[1]!, /^- Round 2: fail; not found after `show widget`: "\(w1\)" 100 times \(the output has it 99 times\) \[/);
  assert.match(earlierRoundLines([{ ...run, errorSignatures: ['runner_fail:<ts> #### Fail Num <n>: fail to find \\(w1\\) 100 times in:'] }])[1]!, /^- Round 2: fail; not found: "\(w1\)" 100 times \[/);
});

test('a check of a number is told with the numbers that stood beside the text, and one that was given the reply to another command with none', () => {
  const age = { op: 'number_before', min: 45, max: 60, text: '(s)', after: 1, index: 1, summary: '' }, pattern = searchPattern({ text: '(s)', operator: age.op, min: 45, max: 60 });
  const says = (command: string, lines: string[], check: Rows = age, words = pattern): string => lastRoundLines({ log: [at(1, 2), ...['host1 executes command: cat /tmp/first.log', at(1, 3), `host1 executes command: ${command}`, `#### Fail Num 1: fail to find ${words} in: `, ...lines]].join('\n'), record: record({ steps: [step(1, 'host1', 'cmd', command)], expects: [check] }, {}) }).find((line) => line.startsWith('- step'))!;
  assert.equal(says('show widget', ['show widget', 'w1  up  61(s)', 'w2  up  9(s)', 'demo#']), '- step 1, a number from 45 to 60 directly before "(s)": the output has 9 and 61 there');
  assert.equal(says('show widget', ['show widget', 'none', 'demo#']), '- step 1, a number from 45 to 60 directly before "(s)": the output does not have that text');
  assert.match(says('cat /tmp/second.log', ['cat /tmp/first.log', 'w1 w1', 'host1# '], { index: 1, text: 'w1', op: 'found_times', count: 5, after: 1, summary: '' }, 'w1 5 times'), /^- step 1, "w1" 5 times\. The text it was given is the reply to an earlier command/);
});

test('a check of an absence that found the text is said to have failed, and so is what the device did not take, with the prompt it stood at', () => {
  const log = '2026-01-02 10:00:01 #### Fail Num 1: successed to find gone in: ';
  const lines = lastRoundLines({ log, record: record({ steps: steps.slice(3, 4), expects: [{ index: 1, text: 'gone', op: 'not_found', after: 1, summary: '' }] }, { syntaxRejected: [{ command: 'show wdget', token: 'wdget', prompt: 'DEMO#' }, { command: 'terminal length 0', runner_own: true }], executionRefused: [{ command: 'widget on w9', prompt: 'DEMO(config)#', reply: ['no such widget'] }], anomalyLines: ['syntax_rejected[DEMO#]: show wdget', '2026-01-02 #### Fail Num 1: successed to find gone in:', 'log.txt: BROKEN PIPE of the runner'] }) });
  assert.equal(lines[5], '- A line that counts as a failure: log.txt: BROKEN PIPE of the runner');
  assert.deepEqual(lines.slice(1, 5), ['Checks that failed:', '- step 1, absence of "gone"', '- The device rejected as a syntax error: DEMO# show wdget (it stopped at wdget)', '- The device refused: DEMO(config)# widget on w9 (it said no such widget)']);
});

test('of a session whose beginning was not returned the first lines are shown at the step whose they are, and else as those of an output that nobody knows the step of', () => {
  const notice = 'device output for this step stands before the part of the session that was returned', gone = (stepIndex: number, commandText: string) => ({ stepIndex, label: '', stepSummary: '', commandText, source: 'plan_step', found: false, sessionName: 'seat.txt', missingNotice: notice });
  const rows = [step(1, 'SEAT_0', 'cmd_config', 'widget on w1'), step(2, 'SEAT_0', 'cmd_enable', 'show widget'), step(3, 'SEAT_0', 'cmd_enable', 'show version')], reads = 'A check reads the whole answer of its step, also a part that was not returned.', ends = (text: string): string => `The returns keep the end of a long session: about ${text.length.toLocaleString('en-US')} characters of seat.txt.`, last = (text: string): string[] => ['3  SEAT_0.cmd_enable: show version', '    | 9.9', ends(text), reads];
  const listed = (text: string, second: Rows, over: Partial<Parameters<typeof lastRoundLines>[0]> = {}, expects: Rows[] = []): string[] => { const lines = lastRoundLines({ log: null, sessions: { 'seat.txt': text }, record: record({ steps: rows, expects }, { stepExcerpts: [gone(1, 'widget on w1'), { ...gone(2, 'show widget'), ...second }, reply(3, 'show version', '9.9')] }), ...over }); return lines.slice(lines.indexOf('1  SEAT_0.cmd_config: widget on w1') + 1, -1); };
  const lost = (which: string, left = ''): string => `    The ${which} not in the record: seat.txt came back without its beginning${left}. Whether ${which.startsWith('replies') ? 'they were' : 'it was'} carried out is not known.`;
  assert.deepEqual(listed('\nw7  1\nw8  1\nDEMO# show version\n9.9', { ending: true }, {}, [{ index: 1, text: 'w99', after: 2, summary: '' }]),
    [lost('reply to step 1 is'), '2  SEAT_0.cmd_enable: show widget', '    The beginning of its output was not returned. The rest, in seat.txt:', '    | w7  1', '    | w8  1', '    check "w99": not known', ...last('\nw7  1\nw8  1\nDEMO# show version\n9.9')]);
  const nothing = (stepIndex: number, commandText: string) => ({ ...gone(stepIndex, commandText), silent: true, missingNotice: PRINTED_NOTHING_MSG });
  assert.ok(lastRoundLines({ log: null, record: record({ steps: rows, expects: [] }, { stepExcerpts: [nothing(1, 'widget on w1'), nothing(2, 'show widget'), reply(3, 'show version', '9.9')] }) }).includes('The device ran 1, 2 and printed nothing.'));
  // Where the session says how much it lacks, what the device printed in all is told.
  const text = '(9000 characters before this line are left out)\nw4  1\nw5  1\nw6  1\nw7  1\nw8  1\nDEMO# show version\n9.9', left = `9000 of about ${9000 + text.length} characters`;
  assert.deepEqual(listed(text, { ending: true }).slice(0, 4), [lost('reply to step 1 is', ` (${left} are left out)`), '2  SEAT_0.cmd_enable: show widget', `    The beginning of its output was not returned (${left} of seat.txt are left out). The rest, in seat.txt:`, '    | w4  1']);
  // Where the program does not know whose the text is, no step is named (matrix row 761), and a few lines of it are enough.
  const nobodys = ['2  SEAT_0.cmd_enable: show widget', lost('replies to steps 1 and 2 are', ` (${left} are left out)`), '    The part of seat.txt that was returned begins in the middle of an output, and it is not known which step that is of:', '    | w4  1', '    | w5  1', '    | w6  1', '    | w7  1', '    | ... (1 more lines)', ...last(text)];
  assert.deepEqual(listed(text, {}), nobodys);
  // What is not known stands there also where the outputs before took all the room.
  const many = Array.from({ length: 8 }, (_, n) => step(n + 1, 'SEAT_0', 'cmd_enable', `show widget ${n}`)), table = (n: number): string => Array.from({ length: 13 }, (_, row) => `w${n}-${row} ${'up '.repeat(27)}`).join('\n');
  const full = lastRoundLines({ log: null, sessions: { 'seat.txt': text }, record: record({ steps: [...many, step(9, 'SEAT_0', 'cmd_config', 'widget on w1')], expects: [] }, { stepExcerpts: [...many.map((_, n) => reply(n + 1, `show widget ${n}`, table(n))), gone(9, 'widget on w1')] }) });
  assert.deepEqual(full.slice(full.indexOf('9  SEAT_0.cmd_config: widget on w1') + 1, -3), [lost('reply to step 9 is', ` (${left} are left out)`), nobodys[2], `    (${nobodys.slice(3, 8).join('\n').length + 1} characters of output stand in the files of the run)`], 'what is known of it and what is not, and of the output how much there is');
});

test('a writer has what the log says of a step that no session shows, and what stands between two others where nobody can tell a reply apart', () => {
  const rows = [step(1, 'host1', 'shell', 'cat /tmp/one.log'), step(2, 'SEAT_0', 'cmd_enable', 'show widget'), step(3, 'SEAT_0', 'cmd_enable', 'show version')], none = (stepIndex: number, commandText: string, more: Rows) => ({ stepIndex, label: '', stepSummary: '', commandText, source: 'plan_step', found: false, ...more });
  const log = [at(1, 2), '#### Success Num 1:success to find one in: ', 'cat /tmp/one.log', 'one 1', at(2, 4), at(3, 5)].join('\n'), sessions = { 'seat.txt': 'DEMO# show widget\nw1  down\nDEMO# show widget\nw1  up\nDEMO# show version\n9.9' };
  const lines = lastRoundLines({ log, sessions, record: record({ steps: rows, expects: [{ index: 1, text: 'one', after: 1, summary: '' }] }, { logFile: 'returns-1/a/log.txt', sessionFiles: {}, stepExcerpts: [none(1, 'cat /tmp/one.log', { missingNotice: 'no session of host1 was returned' }), none(2, 'show widget', { sessionName: 'seat.txt', missingNotice: 'step output could not be uniquely located' }), { ...reply(3, 'show version', '9.9'), sessionName: 'seat.txt', rows: [5, 6] }] }) });
  assert.deepEqual(lines.slice(lines.findIndex((line) => line.startsWith('1  ')), -2), ['1  0 s  host1.shell: cat /tmp/one.log', '    In log.txt:', '    | one 1', '    check "one": held', '2  1 s  SEAT_0.cmd_enable: show widget', '    Its reply cannot be told apart. Between those of the steps around it stands in seat.txt, its command 2 times:', '    | DEMO# show widget', '    | w1  down', '    | DEMO# show widget', '    | w1  up', '3  2 s  SEAT_0.cmd_enable: show version']);
});

test('a writer is told why an analysis that blames the device counts for no defect where the replies to what the plan configured are not in the record, and of no other analysis', () => {
  const blames = { round: 2, sourceFile: 'n', confidence: 'hypothesis', judged: '设备没有报告新状态', remedy: '重跑', label: 'target_side', evidenceQuotes: [] }, rows = [step(1, 'SEAT_0', 'cmd_config', 'widget on w1'), step(2, 'SEAT_0', 'cmd_config', 'widget on w2'), step(3, 'SEAT_0', 'cmd_config', 'widget on w3'), step(4, 'SEAT_0', 'cmd_enable', 'show widget'), step(5, 'SEAT_0', 'cmd_config', 'widget off w3')];
  const last = (unanswered: number[] | undefined, more: Rows = {}, over: Partial<Parameters<typeof lastRoundLines>[0]> = {}): string => lastRoundLines({ log: null, record: record({ steps: rows, expects: [] }, { ...(unanswered ? { unanswered } : {}) }, { attribution: { ...blames, ...more } }), ...over }).at(-1)!;
  const said = (which: string): string => `- The program does not count this run as one that shows a defect of the device: the replies to ${which}, which configure the device, are not in its record, so whether the device had that configuration is not known.`;
  assert.deepEqual([last([1, 2, 3, 5]), last([2]), last([1, 2])], [said('steps 1 to 3 and 5'), said('step 2'), said('steps 1 and 2')]);
  assert.deepEqual([last(undefined), last([1], { label: 'producer_error' }).startsWith('- It proposes')], ['- 设备没有报告新状态', true]);
});

test('an analysis of an earlier round that is cut names its file, and one that is hardly longer is not cut', () => {
  const said = (cause: string) => earlierRoundLines([record({ steps: steps.slice(3, 4), expects: [] }, {}, { attribution: { round: 1, sourceFile: 'rework-2/notes/01.json', confidence: 'hypothesis', judged: '', remedy: '', cause, evidenceQuotes: [] } })]).at(-1)!;
  assert.match(said('a'.repeat(230)), /The analysis then: a{230} \[plan rework-2\/prior-plans\/01\.json, log returns-1\/j\/cases\/c1\/log\.txt\]$/);
  assert.match(said('a'.repeat(300)), /The analysis then: a{220}\.\.\. \(80 more characters\) \[plan .*, log .*, analysis rework-2\/notes\/01\.json\]$/);
});

test('where the runner counts its steps in another way no second is given, and a block is named by its id', () => {
  const block = (id: string, kind: string, commandText: string, more: Rows = {}) => ({ id, kind, object: 'SEAT_0', method: 'cmd_enable', commandText, summary: '', ...more }), blocks = [block('look', 'CAPTURE', 'show widget'), block('pick', 'SELECT_CELL', '', { summary: '[block 2] pick:SELECT_CELL SEAT_0.table_cell() from="look" table={"separator":"|","columns":3} column=2 select={"row":1}' }), block('ask', 'OBSERVE_ASSERT', 'show widget w1')];
  const run = (log: string): string[] => lastRoundLines({ log, record: record({ isBlocks: true, blocks, expects: [{ index: 1, text: 'up', output: 'ask', summary: '' }] }, {}) }), cell = 'from="look" table={"separator":"|","columns":3} column=2 select={"row":1}';
  assert.deepEqual(run([at(1, 2), at(2, 3), at(3, 5)].join('\n')).filter((line) => /^(look|pick|ask) /.test(line)), ['look  0 s  SEAT_0.cmd_enable: show widget', `pick  1 s  a cell of a kept output, ${cell}`, 'ask  2 s  SEAT_0.cmd_enable: show widget w1'], 'a cell that was not taken is a check of its own');
  // In three cases of one real run, with 17 cells among them, no step was told and no second: a cell that is taken has no number beside that of its step.
  assert.deepEqual(run([at(1, 2), at(2, 3), at(3, 4)].join('\n')).filter((line) => /^(look|pick|ask) /.test(line)), ['look  0 s  SEAT_0.cmd_enable: show widget', `pick  1 s  a cell of a kept output, ${cell}`, 'ask  2 s  SEAT_0.cmd_enable: show widget w1']);
  assert.deepEqual(run([at(1, 2), at(3, 9)].join('\n')).filter((line) => /^(look|pick|ask) /.test(line)), ['look  SEAT_0.cmd_enable: show widget', `pick  a cell of a kept output, ${cell}`, 'ask  SEAT_0.cmd_enable: show widget w1']);
});

test('a cell that was not taken is told by what the plan asked for and by the rule of the field list, not by the words of the runner alone', () => {
  const cell = { id: 'pick', kind: 'SELECT_CELL', object: 'SEAT_0', method: 'table_cell', summary: '[block 2] pick:SELECT_CELL SEAT_0.table_cell() from="raw" table={"separator":"|","columns":3} column=2 select={"row":1}' };
  const lines = lastRoundLines({ log: '2026-01-02 10:00:01 #### Fail Num 1: fail to find 取格：恰好取到一格 in: ', record: record({ isBlocks: true, blocks: [{ id: 'raw', kind: 'CAPTURE', object: 'SEAT_0', method: 'cmd_enable', commandText: 'show widget', summary: '' }, cell] }, {}) });
  assert.deepEqual(lines.slice(1, 4), ['Checks that failed:', '- step pick: the executor did not get exactly one cell', '  pick asked for from="raw" table={"separator":"|","columns":3} column=2 select={"row":1}']);
  assert.ok(lines[4]!.startsWith('  How a cell is taken: ') && lines[4]!.includes(NOTES.notes['blocks[].column']));
  assert.match(earlierRoundLines([record({ isBlocks: true, blocks: [cell] }, {})], ['2026-01-02 10:00:01 #### Fail Num 1: fail to find 取格：恰好取到一格 in: '])[1]!, /^- Round 2: fail; not exactly one cell at: pick \[/);
});

test('the analysis is given as a judgement, and an earlier round has one line with its verdict, what it missed, its cause and its files', () => {
  const attribution = { round: 2, sourceFile: 'n', confidence: 'hypothesis', judged: '未通过', cause: '部件没有启用', remedy: '先启用部件', evidenceQuotes: ['never shown'] };
  const lines = lastRoundLines({ log: null, record: record({}, {}, { attribution }) });
  assert.deepEqual(lines.slice(-4), ['What an analysis says of this run. It is the judgement of a model that nobody has confirmed:', '- 未通过', '- Cause: 部件没有启用', '- It proposes: 先启用部件']);
  for (const [reference, source] of [[`tree:${'a'.repeat(64)}/manual/x@${'b'.repeat(64)}`, 'manual'], [`src:${'d'.repeat(64)}`, 'specification']]) assert.equal(lastRoundLines({ log: null, record: record({}, {}, { attribution: { ...attribution, authorConflict: { author: '给出错误', manual: '不报错', reference } } }) }).at(-1), `- It sees a conflict between the author (给出错误) and the ${source} (不报错)`);
  assert.deepEqual(earlierRoundLines([record({}, { logFile: 'returns-1/log.txt', syntaxRejected: [{ command: 'show wdget', prompt: 'DEMO#' }] }, { round: 1, attribution, errorSignatures: ['runner_fail:<ts> #### Fail Num <n>: fail to find hits[ \\t]+9 in:', 'runner_fail:<ts> #### Fail Num <n>: fail to find: hits[ \\t]+9'] })]), [
    '## Earlier rounds of this case\nThe steps of a plan named here stand under slots.plan[0].data of its file.', '- Round 1: fail; not found: "hits 9". The device rejected as a syntax error: DEMO# show wdget. The analysis then: 部件没有启用 [plan rework-2/prior-plans/01.json, log returns-1/log.txt]']);
  assert.deepEqual(earlierRoundLines([]), []);
});

test('of a log without its beginning it is said where the seconds count from, and a plan that is not the one in the writer\'s file is said to be another', () => {
  const rows = ['widget on w1', 'show widget', 'show version'].map((line, i) => step(i + 1, 'SEAT_0', 'cmd_enable', line)), run = record({ steps: rows, expects: [] }, {});
  const said = (more: Partial<Parameters<typeof lastRoundLines>[0]>): string => lastRoundLines({ record: run, log: [at(1, 2), at(2, 3), at(4, 4)].join('\n'), ...more }).find((line) => line.startsWith('What was sent'))!;
  assert.match(said({}), /\. The seconds count from the first step\.$/);
  assert.match(said({ log: [at(2, 3), at(4, 4)].join('\n') }), /\. The log came back without what is before step 2, and the seconds count from where it begins\.$/);
  assert.match(said({ another: true }), /It is not the plan in your file\. A step has the number it has in the file of the plan that ran;/);
});

test('the lines an excerpt left out are counted as lines, a second line that widens a terminal is the writer\'s, and what the executor clears behind the undo is told with it', () => {
  const rows = [step(1, 'host1', 'cmd', HOST_WIDTH_LINE), step(2, 'host1', 'cmd', HOST_WIDTH_LINE), step(3, 'SEAT_0', 'cmd_enable', 'show widget'), step(4, 'SEAT_0', 'cmd_config', 'widget off w1', { cleanup: true })];
  const many = [...Array.from({ length: 28 }, (_, i) => `w${i}`), '... (168 lines, 5000 characters left out) ...', 'w197', 'w198', 'w199'].join('\n');
  const log = ['192.0.2.1 - sends command in enable: show widget', '192.0.2.1 - sends command in config: widget off w1', '192.0.2.1 - sends command in config: clear widgets', '192.0.2.1 - sends command in config: clear widgets'].map((line) => `2026-01-02 10:00:01 ${line}`).join('\n');
  const lines = lastRoundLines({ log, record: record({ steps: rows, expects: [] }, { stepExcerpts: [reply(3, 'show widget', many)] }) });
  assert.ok(lines.includes('1  host1.cmd: stty cols 4000 2>/dev/null || true') && lines.includes('2  SEAT_0.cmd_enable: show widget'), lines.join('\n'));
  assert.ok(lines.includes('    | ... (2 more lines)'), 'behind the first thirty stand two');
  assert.ok(lines.includes('At the end the program undid the configuration: widget off w1. Then the executor sent: clear widgets'));
  const early = lastRoundLines({ log, record: record({ steps: rows, expects: [] }, { stepExcerpts: [reply(3, 'show widget', [...Array.from({ length: 30 }, (_, i) => `w${i}`), '... (168 lines, 5000 characters left out) ...', 'w199'].join('\n'))] }) });
  assert.ok(early.some((line) => line.endsWith('... (169 more lines)')), early.join('\n'));
});

test('what an analysis proposes is told where it lays the failure on the plan, and not where the plan may run again as it is', () => {
  const said = (label: string): string => lastRoundLines({ log: null, record: record({}, {}, { attribution: { round: 2, sourceFile: 'n', confidence: 'hypothesis', judged: '未通过', cause: '原因', remedy: '换一个端口再看一次', label, evidenceQuotes: [] } }) }).join('\n');
  assert.ok(said('producer_error').includes('- It proposes: 换一个端口再看一次'));
  for (const label of ['target_side', 'transient']) assert.ok(said(label).includes('- Cause: 原因') && !said(label).includes('换一个端口'), label);
});

test('the numbers an audit gives to steps of the sent plan are told by the numbers or the ids that the writer\'s file has', () => {
  const plan = (more: Rows) => ({ isBlocks: false, steps: [], blocks: [], expects: [], ...more }) as unknown as Parameters<typeof asWritten>[0];
  const flat = plan({ steps });
  // The sent plan begins with the width of the terminal and the first part of a file: its step 6 is the fourth of the file.
  assert.equal(asWritten(flat, ['块 6 的断言照样成立', 'block 4 and 6 still pass']), 'Its numbers are those of the plan as it was sent: 4 is step 2 of your file, 6 is step 4 of your file.');
  assert.equal(asWritten(flat, ['块 4–6 的回答照样成立']), 'Its numbers are those of the plan as it was sent: 4 is step 2 of your file, 6 is step 4 of your file.', 'both ends of a range');
  assert.equal(asWritten(flat, ['第 4–6 步的断言照样成立，第4、第6步也是']), 'Its numbers are those of the plan as it was sent: 4 is step 2 of your file, 6 is step 4 of your file.', 'and with the number before the word');
  assert.equal(asWritten(flat, ['计划没有把 60K 带出，65535 是另一个值']), null, 'a value is no step');
  assert.equal(asWritten(plan({ steps: steps.slice(3) }), ['块 2 照样通过']), null, 'where nothing was added the numbers are the same');
  const block = (id: string, commandText: string) => ({ id, kind: 'STEP', object: 'host1', method: 'cmd', commandText, summary: '' });
  assert.equal(asWritten(plan({ isBlocks: true, blocks: [block('wide1', HOST_WIDTH_LINE), block('look', 'cat a')] }), ['块 2（cat a）只查名称']), 'Its numbers are those of the plan as it was sent: 2 is the block look of your file.');
});

test('a run that passed between two rounds stands between them, and rounds that no pass interrupts are told as before', () => {
  const round = (n: number) => ({ ...record({}, {}), round: n }) as PriorRoundRecord, passes = [{ after: 1, plan: 'reopen-1/plans-2/01.json', log: 'reopen-1/log.txt' }, { after: 1, plan: '', log: 'deliver-1/log.txt' }, { after: 2, plan: 'deliver-2/plans-1/01.json', log: 'deliver-2/log.txt' }];
  assert.deepEqual(earlierRoundLines([round(1), round(2)], [], passes).slice(1).map((line) => line.replace(/ \[.*?\](?=$)/, '')).map((line) => line.slice(0, 60)), ['- Round 1: fail', '- Then 2 runs passed on the device:', '- Round 2: fail', '- Then a run passed on the device:']);
  assert.deepEqual(earlierRoundLines([], [], []), []);
});

test('the last run says that the executor has published other rules since, and the earlier ones once, behind the last of them that it holds for', () => {
  const SINCE = '- Since then the executor has published other rules.', round = (n: number, otherRules?: true) => ({ ...record({}, {}), round: n, ...(otherRules ? { otherRules } : {}) }) as PriorRoundRecord;
  assert.deepEqual([lastRoundLines({ record: round(2, true), log: null })[1], lastRoundLines({ record: round(2), log: null }).some((line) => line.includes('rules'))], ['The executor has published other rules since this run.', false]);
  const told = (...of: Parameters<typeof earlierRoundLines>): string[] => earlierRoundLines(...of).slice(1).map((line) => /^- (?:Round \d|First a run|Then (?:a run|\d runs))/.exec(line)?.[0] ?? line);
  assert.deepEqual(told([round(1, true), round(2, true), round(3)]), ['- Round 1', '- Round 2', SINCE, '- Round 3']);
  assert.deepEqual(told([round(1, true), round(2, true)]), ['- Round 1', '- Round 2', SINCE]);
  // Of a round whose rules cannot be read nothing is said, and what came before a run that it holds for came before the other rules too.
  assert.deepEqual([told([round(1), round(2, true), round(3)]), told([round(1), round(2)])], [['- Round 1', '- Round 2', SINCE, '- Round 3'], ['- Round 1', '- Round 2']]);
  // Of three runs that passed between two rounds the first two were made before.
  const pass = (after: number, log: string, other_rules?: true) => ({ after, plan: '', log, ...(other_rules ? { other_rules } : {}) });
  assert.deepEqual(told([round(1, true), round(2)], [], [pass(0, 'a', true), pass(1, 'b', true), pass(1, 'c', true), pass(1, 'd')]), ['- First a run', '- Round 1', '- Then 2 runs', SINCE, '- Then a run', '- Round 2']);
  assert.deepEqual(told([], [], [pass(0, 'a', true), pass(0, 'b')]), ['- First a run', SINCE, '- Then a run']);
});

test('beside a run that passed stands what an audit found in its plan later, for a writer that would go back to it', () => {
  const failed = record({}, { logFile: 'r2/log.txt' }), passes = [{ after: 0, plan: 'r0/01.json', log: 'r0/returns-1/j/log.txt' }, { after: 1, plan: 'r3/01.json', log: 'r3/returns-1/j/log.txt' }, { after: 1, plan: 'r4/01.json', log: 'r4/returns-1/j/log.txt' }];
  const lines = (refused?: { in: string; why: string }): string[] => earlierRoundLines([failed], [], passes, refused).filter((line) => line.includes('passed on the device'));
  assert.deepEqual(lines().map((line) => line.includes('audit')), [false, false]);
  assert.deepEqual(lines({ in: 'r4/returns-1', why: 'a missing row passes too' }), [lines()[0], `${lines()[1]}. An audit sent the plan r4/01.json back: a missing row passes too`]);
  assert.ok(lines({ in: 'r0/returns-1', why: 'a missing row passes too' })[0]!.endsWith('. An audit sent the plan r0/01.json back: a missing row passes too'));
  assert.deepEqual(lines({ in: 'r9/returns-1', why: 'x' }), lines(), 'a run that is not among them is not told of');
});
