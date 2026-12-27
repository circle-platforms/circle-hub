// What an analysis is told of a failed run: the question, the run step by step, and each line of output with the number a conclusion names it by.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changeLine, renderAnalystTask, renderPlanFaultTask, type AnalysedRun, type AnalystTaskInput } from './analyst-task.ts';
import type { CompileBriefV1 } from './authoring-brief.ts';
import { buildFailurePacket, evidenceOf } from './failure-packet.ts';
import { HOST_WIDTH_LINE } from './generated/skills/command-tools/plan-lowering/host-file.ts';
import { lastRoundLines } from './last-round.ts';
import { extractCaseDeviceEvidence, MISSING_STEP_NOT_FOUND_MSG, parsePriorPlanSnapshot, PRINTED_NOTHING_MSG, type PriorRoundRecord } from './rework-history.ts';

const ITEM = 'doc-1:c-1', CASE = '990000000000000007', DIR = 'round/returns-1/j', LOG = `${DIR}/log.txt`;
interface Step { call: string; line: string; reply: string[]; at: number; checks?: Array<{ text: string; fails?: true }>; session?: string; script?: string; cleanup?: true }
const QUOTE = { reference: `src:${'1'.repeat(64)}/kityminder@1/n/e1`, text: '合成期望' };

/** A run in the shapes the executor and the gateway return: a log that prints what a check searched, and a session for each device and host. */
function ran(steps: readonly Step[], over: { scripts?: Array<{ name: string; program: string }>; log?: (lines: string[]) => string[]; sessions?: (texts: Record<string, string>) => Record<string, string>; rejected?: boolean } = {}): AnalysedRun {
  const sessions: Record<string, string[]> = {}, log = ['2026-01-02 08:00:00 ***   case discription    ***'], failed: string[] = [];
  let number = 2, check = 0;
  for (const step of steps) {
    const [object = '', method = ''] = step.call.split('.'), host = object === 'host1', at = `2026-01-02 08:00:${String(step.at).padStart(2, '0')}`, session = step.session ?? (host ? 'host1.txt' : 'dut0.txt'), prompt = host ? 'root@host1:~# ' : 'DUT#';
    log.push(`${at} #######   step${number}: 步骤${number}`);
    if (object === 'time') { number++; continue; }
    log.push(host ? `${at} host1 executes command: ${step.line}` : `${at} 192.0.2.1 - sends command in ${method}: ${step.line}`);
    sessions[session] = [...(sessions[session] ?? []), `${prompt}${step.line}`, ...step.reply];
    for (const { text, fails } of step.checks ?? []) { check++; log.push(`${at} #### ${fails ? 'Fail' : 'Success'} Num ${check}: ${fails ? 'fail' : 'successed'} to find ${text} in : `, ...[step.line, ...step.reply].map((line) => `${at} ${line}`)); if (fails) failed.push(`2026-01-02 08:01:00 #### Fail Num ${check}: fail to find: ${text}`); }
    number += 1 + (step.checks?.length ?? 0);
  }
  log.push(`2026-01-02 08:01:00 ################# The failed check point num:   ${failed.length}   ####`, ...failed);
  const texts = Object.fromEntries(Object.entries(sessions).map(([name, lines]) => [name, [...lines, name === 'host1.txt' ? 'root@host1:~# ' : 'DUT#'].join('\r\n')])), held = over.sessions?.(texts) ?? texts, logText = (over.log?.(log) ?? log).join('\n');
  const plan = parsePriorPlanSnapshot({ item: ITEM, handling: 'handled', slots: { plan: [{ text: '编写者的话', quotes: [], data: { bucket: 'bed-a', blocks: [], replacements: [], ...(over.scripts ? { scripts: over.scripts.map((one) => ({ ...one, purpose: '合成脚本' })) } : {}),
    steps: steps.map((step, n) => { const [object, method] = step.call.split('.'); return { object, method, args: step.script ? ['host1', step.script, '80'] : [step.line], keywords: {}, description: `步骤${n}`, ...(step.cleanup ? { cleanup: true } : {}) }; }), expects: steps.flatMap((step, n) => (step.checks ?? []).map(({ text }) => ({ text, after: n + 1, quote: QUOTE }))) } }] } }, new Set([ITEM, CASE]));
  const files = Object.entries(held).map(([name, text]) => ({ name, file: `${DIR}/${name}`, text })), index = { jobs: [{ job: 'j', plan_run: null, rows: [{ item: CASE, verdict: 'fail', log: 'j/log.txt', sessions: Object.fromEntries(files.map((one) => [one.name, `j/${one.name}`])), syntax_rejected: [], execution_refused: over.rejected ? [{ command: steps[0]!.line, prompt: 'DUT#', reply: ['no room'], session: 'dut0.txt' }] : [] }] }] };
  const deviceEvidence = extractCaseDeviceEvidence({ round: 2, returnsIndex: index, caseIds: new Set([CASE]), sessionTexts: new Map(files.map((one) => [one.name, { path: one.file, text: one.text }])), logText, logPath: LOG, priorPlan: plan });
  const sent = { steps: steps.map((step, n) => ({ number: `[${n + 1}]`, description: `步骤${n}`, command: `${step.call}: ${step.script ?? step.line}` })), expects: steps.flatMap((step, n) => (step.checks ?? []).map(({ text }) => ({ text, after: n + 1 }))) };
  const packet = buildFailurePacket({ pack: 'case-compile@test', autoid: CASE, round: 2, verificationRun: 'run_synthetic', job: 'j', verdict: 'fail', log: { file: LOG, text: logText }, sessions: files.map(({ file, text }) => ({ file, text })), rejected: [], plan: { file: 'cases/00/ready/00.json', text: '{}', summary: '编写者的话' }, sent, programs: plan.texts ?? [], commands: [], batch: null, rounds: [] });
  return { packet, record: { round: 2, plan, deviceEvidence, gateRefusals: [], errorSignatures: [] }, log: logText, sessions: Object.fromEntries(files.map((one) => [one.name, { path: one.file, text: one.text }])) };
}
const INPUT: AnalystTaskInput = { autoid: CASE, path: ['合成文档', '部件'], atoms: [{ atom_id: 'a1', kind: 'step', text: '开启部件' }, { atom_id: 'a2', kind: 'expectation', text: '显示 w1  up' }], rulings: ['只看 w1'], round: 2, limit: 3, brief: null, run: null, rounds: [], logs: [], texts: 'round/analysis/00.texts', ofPlan: [], tried: [], said: [], specifications: [], left: [], before: [], files: ['The manual: manual.txt'], workDir: '/work', scope: '用户的话' };
const told = (run: AnalysedRun | null, over: Partial<AnalystTaskInput> = {}) => renderAnalystTask({ ...INPUT, run, ...over });
/** The lines of output of a task, each with its number and the file that it stands under. */
function named(text: string): Array<{ id: string; line: number; said: string }> {
  let file = '';
  return text.split('\n').flatMap((said) => {
    const under = /^ {4}(?:In|.* in) (\S+):$|^ {4}as at step .* \((\S+) lines? /.exec(said), row = /^ {4}(\d+) \| (.*)$/.exec(said);
    if (under) file = under[1] ?? under[2]!;
    return row ? [{ id: file, line: Number(row[1]), said: row[2]! }] : [];
  });
}

const TABLE = ['name  state', 'w1  down'], READ: Step = { call: 'dut0.enable', line: 'show widget', reply: TABLE, at: 9, checks: [{ text: 'w1  up', fails: true }, { text: 'name' }] };

test('a task begins with its question and the words of the author, and tells the run by its steps: when, what was sent, what came back, and what each check said', () => {
  const { text } = told(ran([{ call: 'dut0.config', line: 'widget on "w1"', reply: ['no room'], at: 3 }, READ], { rejected: true }));
  assert.match(text, /^# Why test case 990000000000000007 failed in round 2 of at most 3\n\nWhat kept the device from showing in this run what the author expects, and what has to change in the plan\? Or why can no plan show it\?\n/);
  assert.match(told(ran([READ]), { round: 4 }).text, /^# Why test case 990000000000000007 failed in round 4\n/, 'a round behind the limit used none up');
  for (const line of ['Path in the mind map of the author, its title first: 合成文档 > 部件', '- a2, expected result: 显示 w1  up', '- Decided by the user: 只看 w1', '- step 2, "w1  up" (log lines 6, 15)', '- The device refused: DUT# widget on "w1" (it said no room)', '1  0 s  dut0.config: widget on "w1"', '    In dut0:', '    2 | no room', '2  6 s  dut0.enable: show widget', '    4 | name  state', '    5 | w1  down', '    check "w1  up": FAILED', '    check "name": held', '- The manual: manual.txt'])
    assert.ok(text.split('\n').includes(line), `${line}\n${text}`);
  assert.ok(!text.includes('编写者的话') && text.trimEnd().endsWith('## What the user asked for, word for word\n用户的话'));
  // A number that only the task knows comes back in the sentences for the report and for the next writer.
  assert.doesNotMatch(text, /\b[EFS]\d+\b/);
});

test('a command to a test host stands as it was sent, with its runs of blanks and whole, and a device command with one blank for each', () => {
  const written = "echo -e 'while n:\\n  q.append(n)' >>/tmp/a.py", long = `printf '${'if x:\\n    y()\\n'.repeat(120)}' >/tmp/b.py`;
  const lines = told({ ...ran([{ call: 'host1.shell', line: written, reply: [], at: 2 }, { call: 'host1.shell', line: long, reply: ['done'], at: 3 }, { ...READ, line: 'show  widget', at: 9 }]), onHost: (object) => object === 'host1' }).text.split('\n');
  for (const line of [`1  0 s  host1.shell: ${written}`, `2  1 s  host1.shell: ${long}`, '3  7 s  dut0.enable: show widget']) assert.ok(lines.includes(line), lines.join('\n'));
});

test('every line of output in a task stands in the named file under its number, also behind a carriage return that ends a line, and a conclusion can quote it', () => {
  const run = ran([{ call: 'dut0.config', line: 'widget on', reply: ['50%\r80%\rdone', 'HTTP/2 200 \r', 'via: w\r', '\r', 'last'], at: 1 }, { ...READ, reply: ['', 'name  state', '', 'w1  down'] }]), lines = named(told(run).text);
  assert.ok(lines.length >= 4, JSON.stringify(lines));
  for (const { id, line, said } of lines) {
    const taken = evidenceOf(run.packet, { excerpt: id, from_line: line, to_line: line });
    assert.ok('text' in taken && taken.text.trimEnd() === said.trimEnd(), `${id}:${line} ${said} ${JSON.stringify(taken)}`);
  }
  for (const said of ['done', 'HTTP/2 200 ', 'via: w', 'last', 'w1  down']) assert.ok(lines.some((one) => one.said === said), said);
});

test('a reply that stands above is named with its lines, and of a long one the lines that are not shown are', () => {
  const rows = Array.from({ length: 400 }, (_, n) => `row ${n} of a long table`), run = ran([{ ...READ, checks: [] }, { ...READ, at: 12, checks: [] }, { call: 'dut0.enable', line: 'show long', reply: rows, at: 13 }, { ...READ, at: 14 }]), { text } = told(run);
  assert.match(text, /^2 {2}\d+ s {2}dut0\.enable: show widget\n {4}as at step 1 \(dut0 lines 5-6\)$/m);
  assert.ok(text.includes('row 0 of a long table') && text.includes('row 399 of a long table') && text.length < 9_000, String(text.length));
  const [, from, to] = /^ {4}\.\.\. \(not shown: lines (\d+)-(\d+)\)$/m.exec(text)!.map(Number), shown = named(text).filter((one) => one.said.startsWith('row '));
  assert.equal(to! - from! + 1 + shown.length, rows.length);
  assert.ok(!shown.some((one) => one.line >= from! && one.line <= to!));
});

test('a reply that lost a row since the step before is not told as the same, and one of which a row changed is told by that row', () => {
  const read = (reply: string[], at: number): Step => ({ ...READ, reply, at, checks: [] }), { text } = told(ran([read(['name  state', 'w1  up', 'w2  up'], 1), read(['name  state', 'w1  up'], 2), read(['name  state', 'w1  up'], 3), read(['name  state', 'w1  down'], 4), READ]));
  assert.match(text, /^2 {2}1 s .*\n {4}In dut0:\n {4}6 \| name {2}state\n {4}7 \| w1 {2}up\n3 {2}2 s .*\n {4}as at step 2 \(dut0 lines 9-10\)\n4 {2}3 s .*\n {4}as at step 2, but for \(dut0 lines 12-13\)\n {4}13 \| w1 {2}down$/m);
});

test('the script behind a failed check stands in the task with its lines numbered, and one that no failed check read is named by its file', () => {
  const program = (name: string, more = 0): string => ['import time', ...Array.from({ length: more }, (_, n) => `x${n} = ${n}`), `print("${name} done")`].join('\n'), scripts = [{ name: 'client.py', program: program('client') }, { name: 'peer.py', program: program('peer', 30) }, { name: 'other.py', program: program('other', 30) }];
  const call = (name: string, at: number, checks: Step['checks'] = []): Step => ({ call: 'host1.run', line: `python3 <internal-path> run ${at}-9c12ab34 20 ${name} 80`, script: name, reply: [`${name} said`], at, checks });
  const { text, files } = told(ran([call('peer.py', 1), call('other.py', 2), call('client.py', 3, [{ text: 'client done', fails: true }])], { scripts }));
  assert.match(text, /^ {4}The text of client\.py:\n {7}1 {2}import time\n {7}2 {2}print\("client done"\)$/m);
  assert.match(text, /^ {4}The text of peer\.py, 32 lines, is in round\/analysis\/00\.texts\/peer\.py$/m);
  assert.deepEqual(files, scripts.slice(1).map((one) => ({ path: `round/analysis/00.texts/${one.name}`, text: one.program })));
  const twice = ran([READ], { scripts });
  twice.record.plan!.texts = [1, 2].map((n) => ({ ...twice.record.plan!.texts![1]!, text: `print(${n})\n`.repeat(9_000) }));
  assert.deepEqual(told(twice).files.map((one) => one.path), ['round/analysis/00.texts/peer.py', 'round/analysis/00.texts/2-peer.py'], 'two hosts have a file of this name each');
});

test('a check that was given the reply to an earlier command says so in place of a reply, and a reply that no session has is taken from the log', () => {
  const dig = (name: string): string[] => ['', `; <<>> DiG 9 <<>> @192.0.2.1 ${name}`, `${name}. 60 IN A 192.0.2.9`], late: Step = { call: 'host1.shell', line: 'dig @192.0.2.1 two.example', reply: dig('one.example'), at: 5, checks: [{ text: '192.0.2.10', fails: true }] };
  const steps: Step[] = [{ call: 'host1.shell', line: 'dig @192.0.2.1 one.example', reply: dig('one.example'), at: 2, checks: [{ text: '192.0.2.9' }] }, late], run = ran(steps, { sessions: ({ 'host1.txt': text = '', ...rest }) => ({ ...rest, 'dut0.txt': 'DUT#', 'host1.txt': text.split('\r\n').slice(-1).join('') }) }), { text } = told(run);
  assert.match(text, /^1 .*one\.example\n {4}In log:\n {4}\d+ \| dig @192\.0\.2\.1 one\.example\n {4}\d+ \| ; <<>> DiG 9 <<>> @192\.0\.2\.1 one\.example$/m);
  assert.match(text, /^2 .*two\.example\n {4}The check was given the reply to an earlier command of this host, dig @192\.0\.2\.1 one\.example \(log lines \d+-\d+\)\.$/m);
  assert.match(text, /^ {2}It was given the reply to an earlier command of this host \(.*\): the readings of the host run one command behind\.$/m);
});

const READ_LOG = (line: string, reply: string[], at: number): Step => ({ call: 'host1.shell', line, reply, at });
test('of a session that came back without its beginning, the rest of the output it begins in stands at its step, and the steps before have none', () => {
  const run = ran([READ_LOG('cat /tmp/one.log', ['one 1'], 1), READ_LOG('cat /tmp/two.log', ['two 1', 'two 2', 'two 3', 'two 4'], 2), READ_LOG('cat /tmp/three.log', ['three 1'], 3), READ], { sessions: ({ 'host1.txt': text = '', ...rest }) => ({ ...rest, 'host1.txt': `(900 characters before this line are left out)\r\n${text.slice(text.indexOf('two 3'))}` }) }), { text } = told(run);
  assert.match(text, /^2 {2}\d s {2}host1\.shell: cat \/tmp\/two\.log\n {4}The beginning of its output was not returned \(900 of about 1019 characters of host1 are left out\)\. The rest, in host1:\n {4}2 \| two 3\n {4}3 \| two 4\n3 {2}\d s {2}host1\.shell: cat \/tmp\/three\.log\n {4}In host1:\n {4}5 \| three 1$/m);
  assert.match(text, /^1 {2}\d s {2}host1\.shell: cat \/tmp\/one\.log\n {4}The reply to step 1 is not in the record: host1 came back without its beginning \(900 of about 1019 characters are left out\)\. Whether it was carried out is not known\.\n2 /m);
  assert.ok(!text.includes('characters before this line') && !text.includes('begins in the middle'), text);
});

const SET = (line: string, at: number): Step => ({ call: 'dut0.config', line, reply: [], at });
// Matrix row 761 (2026-12-26). The device had refused the command of the last of these steps, and that was cut off. Under that step the task had the end of an earlier read of the next one as "the rest of its output", and of the others it said nothing where they stand: the analyst took it that the device had
// carried out all of them.
test('where the step behind the gap is one that is read again, the text at the beginning of the session is laid to none, and the steps before say behind the last of them that nobody knows what became of them', () => {
  const end = ['w8  down', 'w9  down'], { text } = told(ran([SET('widget on "w1"', 1), SET('widget pool "p1"', 2), SET('widget start "w1"', 3), READ], { sessions: ({ 'dut0.txt': text = '' }) => ({ 'dut0.txt': ['(126350 characters before this line are left out)', ...end, text.slice(text.indexOf('DUT#show widget'))].join('\r\n') }) }));
  assert.ok(text.includes(['1  0 s  dut0.config: widget on "w1"', '2  1 s  dut0.config: widget pool "p1"', '3  2 s  dut0.config: widget start "w1"',
    '    The replies to steps 1 to 3 are not in the record: dut0 came back without its beginning (126350 of about 126465 characters are left out). Whether they were carried out is not known.',
    '    The part of dut0 that was returned begins in the middle of an output, and it is not known which step that is of:', '    2 | w8  down', '    3 | w9  down', '4  8 s  dut0.enable: show widget', '    In dut0:', '    5 | name  state', ''].join('\n')), text);
  assert.doesNotMatch(text, /The beginning of its output|No output is here/);
  // The text gets little room, and what of it is not shown is named by its lines.
  const long = told(ran([SET('widget on "w1"', 1), READ], { sessions: ({ 'dut0.txt': text = '' }) => ({ 'dut0.txt': ['(9 characters before this line are left out)', ...Array.from({ length: 300 }, (_, n) => `gadget ${n} is up`), text.slice(text.indexOf('DUT#show widget'))].join('\r\n') }) })).text;
  assert.match(long, /which step that is of:\n(?: {4}\d+ \| gadget \d+ is up\n)+ {4}\.\.\. \(not shown: lines \d+-\d+\)\n(?: {4}\d+ \| gadget \d+ is up\n)+2 /);
  assert.ok(named(long).filter((one) => one.said.startsWith('gadget')).length < 25);
});

test('a step without a reply says where it stands what is not known: those of one kind in a row once, behind the last of them, also over a wait, and one that printed nothing has no line', () => {
  const steps = [SET('widget on "w1"', 1), SET('widget on "w2"', 2), { call: 'time.sleep', line: '', reply: [], at: 3 }, SET('widget on "w3"', 4), READ, SET('widget off "w1"', 10), READ_LOG('probe one', ['PONG'], 11), SET('widget off "w2"', 12), SET('widget off "w3"', 13)];
  const run = ran(steps, { sessions: ({ 'dut0.txt': text = '', ...rest }) => ({ ...rest, 'dut0.txt': `(40 characters before this line are left out)\r\n${text.slice(text.indexOf('DUT#show widget')).replace(/DUT#widget off "w[23]"\r\n/g, '')}` }) }), lines = told(run).text.split('\n');
  const at = (line: string): string => lines[lines.indexOf(line) + 1]!;
  for (const [line, next] of [['1  0 s  dut0.config: widget on "w1"', '2  1 s  dut0.config: widget on "w2"'], ['3  2 s  wait', '4  3 s  dut0.config: widget on "w3"'], ['4  3 s  dut0.config: widget on "w3"', '    The replies to steps 1 to 4 are not in the record: dut0 came back without its beginning (40 of about 152 characters are left out). Whether they were carried out is not known.'],
    ['6  9 s  dut0.config: widget off "w1"', '7  10 s  host1.shell: probe one'], ['9  12 s  dut0.config: widget off "w3"', '    Steps 8 and 9 are not found in dut0: what they printed, and whether they were carried out, is not known.']] as const) assert.equal(at(line), next, `${line}\n${lines.join('\n')}`);
  assert.ok(lines.some((line) => line.includes('What a step printed stands here whole, and a step with nothing under it printed nothing, unless a line under it or under the last of several steps says what is not shown or not known;')));
  // What an executor with a file for each step knows of one without a file, and a session that did not come back.
  const said = (change: object): string => { const other = ran([SET('widget on "w1"', 1), READ]), [first] = other.record.deviceEvidence!.stepExcerpts; Object.assign(first!, { found: false, silent: undefined, rows: undefined, excerpt: undefined }, change); return told(other).text.split('\n').find((_, n, all) => all[n - 1] === '1  0 s  dut0.config: widget on "w1"')!; };
  assert.deepEqual([said({ silent: true, missingNotice: PRINTED_NOTHING_MSG }), said({ sessionName: undefined, missingNotice: 'no session of dut0 was returned' }), said({ missingNotice: MISSING_STEP_NOT_FOUND_MSG })],
    ['2  8 s  dut0.enable: show widget', '    The reply to step 1 is not in the record: no session of dut0 was returned. Whether it was carried out is not known.', '    Step 1 is not found in dut0: what it printed, and whether it was carried out, is not known.']);
});

// A writer took the end of an output for that of a step which the analyst was told nobody knows it of: the two had their lines from different code (2026-12-26).
test('the next writer and the one who is asked for a fault of the plan have the words of the analyst for replies that are not in the record', () => {
  const cut = (from: string) => ({ 'dut0.txt': text = '', ...rest }: Record<string, string>): Record<string, string> => ({ ...rest, 'dut0.txt': `(70 characters before this line are left out)\r\nw8  up\r\n${text.slice(text.indexOf(from))}` });
  const steps = [SET('widget on "w1"', 1), READ_LOG('probe one', ['PONG'], 2), SET('widget on "w2"', 3), { ...READ, at: 4, checks: [{ text: 'name' }] }, SET('widget off "w1"', 10), READ, SET('widget off "w2"', 12)];
  for (const [run, expected] of [
    [ran(steps, { sessions: cut('DUT#show widget') }), [/^ {4}The reply to step 1 is not in the record: dut0 came back without its beginning \(70 of about \d+ characters are left out\)\. Whether it was carried out is not known\.$/, /^ {4}The reply to step 3 is not in the record: dut0 came back without its beginning\. Whether it was carried out is not known\.$/, /^ {4}The part of dut0 that was returned begins in the middle of an output, and it is not known which step that is of:$/]],
    [ran([READ_LOG('probe one', ['one'], 1), READ_LOG('probe two', ['two 1', 'two 2'], 2), READ_LOG('probe three', ['three'], 3), READ], { sessions: ({ 'host1.txt': text = '', ...rest }) => ({ ...rest, 'host1.txt': `(80 characters before this line are left out)\r\n${text.slice(text.indexOf('two 2'))}` }) }), [/^ {4}The reply to step 1 is not in the record: host1 came back/, /^ {4}The beginning of its output was not returned \(80 of about \d+ characters of host1 are left out\)\. The rest, in host1:$/]],
    [ran([READ_LOG('probe one', ['PONG'], 1), SET('widget on "w1"', 2), READ], { sessions: ({ 'dut0.txt': text = '' }) => ({ 'dut0.txt': text }) }), [/^ {4}The reply to step 1 is not in the record: no session of host1 was returned\. Whether it was carried out is not known\.$/]],
    [ran([SET('widget on "w1"', 2), READ], { sessions: () => ({}) }), [/^ {4}The reply to step 1 is not in the record: no session was returned\. Whether it was carried out is not known\.$/, /^ {4}In log:$/]],
    [ran([SET('widget on "w1"', 1), SET('show gadget', 2), READ], { sessions: ({ 'dut0.txt': text = '' }) => ({ 'dut0.txt': text.replace('DUT#show gadget', 'DUT#show gadget\r\ng1\r\nDUT#show gadget\r\ng2') }) }), [/^ {4}Its reply cannot be told apart\. Between those of the steps around it stands in dut0, its command 2 times:$/]],
  ] as const) {
    const said = (text: string): string[] => text.split('\n').filter((line) => /^ {4}(?!\d+ \||\||check |as at step |In (?!log))/.test(line)).map((line) => line.replaceAll('.txt', '')), analyst = said(told(run).text), texts = Object.fromEntries(Object.entries(run.sessions).map(([name, { text }]) => [name, text]));
    assert.equal(analyst.length, expected.length, analyst.join('\n'));
    for (const [n, pattern] of expected.entries()) assert.match(analyst[n]!, pattern);
    assert.deepEqual(said(lastRoundLines({ record: run.record, log: run.log, sessions: texts }).join('\n')), analyst, 'the next writer');
    assert.deepEqual(said(renderPlanFaultTask({ ...INPUT, run }, { lines: [], told: '## The run' }).text), analyst, 'the one who is asked for a fault');
  }
});

test('of a step whose reply cannot be told apart is said how often its command stands there', () => {
  const run = ran([SET('widget on "w1"', 1), READ, SET('widget off "w1"', 20)], { sessions: ({ 'dut0.txt': text = '' }) => { const read = text.slice(text.indexOf('DUT#show widget'), text.indexOf('DUT#widget off')); return { 'dut0.txt': text.replace(read, read.repeat(3)) }; } });
  assert.match(told(run).text, /^2 {2}8 s {2}dut0\.enable: show widget\n {4}In log:/m, 'what the check read stands in the log');
  run.log = run.log!.split('\n').filter((line) => !/Num \d+: .* in : $/.test(line)).join('\n');
  assert.match(told(run).text, /^2 {2}8 s {2}dut0\.enable: show widget\n {4}Its reply cannot be told apart\. Between those of the steps around it stands in dut0, its command 3 times:$/m);
});

test('what a script printed stands at its step, and not the reason that the executor writes under a check of its own', () => {
  const own = ['2026-01-02 08:00:03 #### Fail Num 9: fail to find 脚本正常结束 in: ', '2026-01-02 08:00:03 host1 上的 ask.py：脚本以退出码 1 结束'], error = ['Traceback (most recent call last):', 'ConnectionError'], ask = (checks: Step['checks']): Step => ({ call: 'host1.run', line: 'ask.py w1', reply: error, at: 3, checks });
  const text = (checks: Step['checks']): string => told(ran([ask(checks), READ], { log: (lines) => lines.flatMap((line) => (line.includes('executes command: ask.py') ? [line, ...own] : [line])), sessions: ({ 'dut0.txt': dut = '' }) => ({ 'dut0.txt': dut, 'host1.txt': 'root@host1:~# ' }) })).text;
  assert.match(text([{ text: 'ANSWER', fails: true }]), /^1 {2}0 s {2}host1\.run: ask\.py w1\n {4}In log:\n {4}\d+ \| ask\.py w1\n {4}\d+ \| Traceback \(most recent call last\):\n {4}\d+ \| ConnectionError\n {4}check "ANSWER": FAILED$/m);
  assert.match(text([]), /^1 {2}0 s {2}host1\.run: ask\.py w1\n {4}In log:\n {4}\d+ \| host1 上的 ask\.py：脚本以退出码 1 结束$/m, 'where the log has nothing else, that');
});

test('steps whose replies cannot be told apart have what their session holds between the others, once', () => {
  // The retained text lost characters at both line breaks. A complete wrapped echo is identifiable.
  const broken = (text: string): string => text.replaceAll('cat /tmp/a-rather-long-name.log', 'cat /tmp/a-rather-long-n\r\nme.log');
  const run = ran([READ_LOG('echo begin', ['begin'], 1), READ_LOG('cat /tmp/a-rather-long-name.log', ['long 1', 'long 2'], 2), READ_LOG('rm -f /tmp/nothing.log', [], 3), READ_LOG('echo end', ['end'], 4), READ], { sessions: ({ 'host1.txt': text = '', ...rest }) => ({ ...rest, 'host1.txt': broken(text).replace('rm -f /tmp/nothing.log', 'rm -f /tmp/not\r\ning.log') }) }), { text } = told(run);
  assert.match(text, /^2 {2}1 s {2}host1\.shell: cat .*\n {4}Its reply cannot be told apart\. Between those of the steps around it stands in host1:\n(?: {4}\d \| .*\n)* {4}5 \| long 1\n {4}6 \| long 2\n(?: {4}\d \| .*\n)*3 {2}2 s {2}host1\.shell: rm -f .*\n {4}Its reply cannot be told apart either: see step 2\.$/m);
  assert.equal(text.split('| long 1').length, 2);
});

// No contract says how much of an output its executor keeps in the file of a step: what one of them does was told as true of every executor.
test('the file that an executor writes of one step is not called cut, and nothing is said of its end', () => {
  const reply = Array.from({ length: 900 }, (_, n) => `row ${n} of it`), long = (chars: number): string => told(ran([{ call: 'dut0.enable', line: 'show long', reply, at: 3, checks: [] }], { sessions: ({ 'dut0.txt': text = '' }) => ({ 'cli-33.txt': text.slice(0, chars) }) })).text;
  for (const text of [long(400), long(8_192)]) { assert.match(text, /cli-33\.txt \(\d+ lines\)/); assert.doesNotMatch(text, /the stored text ends here/); }
});

test('what the executor wrote into a session, an output that no prompt closes and a file sent compressed are said', () => {
  const packed: Step = READ_LOG('printf %s H4sIAAAA >/tmp/x.py.b64 && base64 -d </tmp/x.py.b64 | gzip -d >/tmp/x.py && rm -f /tmp/x.py.b64', [], 1), open = READ_LOG('cat /tmp/x.log', ['still at work'], 2);
  const run = ran([packed, open, READ], { sessions: ({ 'host1.txt': host = '', 'dut0.txt': dut = '' }) => ({ 'host1.txt': host.slice(0, host.lastIndexOf('\r\n')), 'dut0.txt': `${dut}\r\n[SESSION_RESTORED] the session had ended before the cleanup` }) }), { text } = told(run);
  assert.match(text, /^1 {2}0 s {2}host1\.shell: file \/tmp\/x\.py\n {4}Its text is not here: the plan sent it compressed\.$/m);
  assert.match(text, /^ {4}\d \| still at work\n {4}\.\.\. \(the stored text ends here; no prompt follows in it\)$/m);
  assert.match(text, /^The executor itself wrote in dut0, line 5: \[SESSION_RESTORED\] the session had ended before the cleanup$/m);
});

test('a line of the log has no control characters in a task', () => {
  const { text } = told(ran([{ ...READ, reply: ['\u001b[A\u0000\u0000up\u001b[K'] }], { sessions: ({ 'dut0.txt': _, ...rest }) => ({ ...rest, 'host1.txt': 'root@host1:~# ' }) }));
  assert.match(text, /^ {4}In log:\n(?: {4}\d \| .*\n)* {4}\d \| up$/m);
  assert.doesNotMatch(text, /[\u0000-\u0008\u000b-\u001f]/);
});

test('what the executor wrote into a session is told of each, also where another has the same words at the same line', () => {
  const steps = (session: string): Step[] => [{ ...READ, session, checks: [] }], remark = (text: string): string => `${text}\r\n[SESSION_RESTORED] the session had ended`;
  const { text } = told(ran([...steps('dut0.txt'), ...steps('dut1.txt')], { sessions: (all) => Object.fromEntries(Object.entries(all).map(([name, said]) => [name, remark(said)])) }));
  assert.ok(named(text).some((one) => one.id === 'dut0' && one.line === 5 && one.said.startsWith('[SESSION_RESTORED]')), text);
  assert.match(text, /^The executor itself wrote in dut1, line 5: \[SESSION_RESTORED\] the session had ended$/m);
});

test('an expected result stands with how the recomposition read it, and what is left open without who settles it and by when', () => {
  const row = (atom: string, state: string, reason: string) => ({ atom, state, reason, prerequisites: [], origin: 'record.preconditions' as const });
  const brief = { materials: { original_case: { recomposition: { unresolved_unknowns: ['[atom a2] 没有写在哪里看 (next: 由编写时选定; owner: 编写模型; due: 脚本编写之前)', '[atom a1] 没有写名字'] } }, bed_facts: { facts_status: 'manifest_unavailable' },
    prerequisites: { from_product_catalog: [], from_recompose_states: [row('a2', 'settled', '看 w1 那一行的 state 列'), row('a2', 'settled', '只看 w1'), row('a2', 'missing_prerequisite', '先有 w1'), row('a1', 'settled', '在全局配置里开启')] } } } as unknown as CompileBriefV1;
  const { text } = told(ran([READ]), { brief });
  assert.ok(text.includes('- a1, step: 开启部件\n- a2, expected result: 显示 w1  up\n  How another model read it for this build: 看 w1 那一行的 state 列\n- Decided by the user: 只看 w1\n'), text);
  assert.ok(text.includes('- Has to be set up first: 先有 w1\n- Left open: [atom a2] 没有写在哪里看 (next: 由编写时选定)\n- Left open: [atom a1] 没有写名字\n'), text);
  assert.doesNotMatch(text, /owner|due:|在全局配置里开启/);
});

// What such a line asks to be set up was a row on what the case does not say until there were rows for the lines, and stood here.
test('what the recomposition says of the lines of the author\'s note stands with what it found, as in the task of a writer, and whoever reads the plan for a fault is told nothing of it', () => {
  const branch = [{ line: '部件都要启用', rows: [{ line: '部件都要启用', summary: '默认停用，要执行 widget on', quote: '部件创建后默认停用。', source_refs: [`tree:${'a'.repeat(64)}/manual/widgets@${'4'.repeat(64)}`] }, { line: '部件都要启用', summary: 'a1 只看一个部件', replaced_by: 'a1' }] }], run = ran([READ]), { text } = told(run, { branch });
  const block = ['## What the recomposition of the case found', 'Another model wrote these sentences before the first plan; nobody has confirmed them.', 'What the author wrote once for every case of the branch, line by line:', '- “部件都要启用”', '  Its reading: 默认停用，要执行 widget on',
    `  From a source, word for word: “部件创建后默认停用。” (tree:${'a'.repeat(12)}/manual/widgets@${'4'.repeat(12)})`, '  Its reading: a1 只看一个部件', '  It judges that a1 says otherwise', '', ''].join('\n');
  assert.ok(text.includes(block), text);
  assert.deepEqual([text.replace(block, ''), told(run, { branch: [] }).text], [told(run).text, told(run).text], 'nothing else changes, and nothing where a record says nothing of such a line');
  assert.ok(!renderPlanFaultTask({ ...INPUT, run, branch }, { lines: [], told: '' }).text.includes('widget on'));
});

test('what the executor cleared stands behind the undo of the plan, and what it clears between two cases where its rules say so', () => {
  const undo = 'widget off', steps: Step[] = [{ call: 'dut0.config', line: 'widget on', reply: [], at: 1 }, READ, { call: 'dut0.config', line: undo, reply: [], at: 10, cleanup: true }];
  const run = ran(steps, { log: (lines) => lines.flatMap((line) => (line.endsWith(`: ${undo}`) ? [line, line.replace(undo, 'clear widget all'), line.replace(undo, 'clear log')] : [line])) });
  const brief = { materials: { original_case: { recomposition: { unresolved_unknowns: [] } }, bed_facts: { facts_status: 'manifest_unavailable' }, prerequisites: { from_product_catalog: [], from_recompose_states: [] }, commands_and_manual: { runner_cleanup: { objects: ['dut0', 'dut1'] } } } } as unknown as CompileBriefV1;
  assert.match(told(run, { brief }).text, /^At the end the program undid the configuration: widget off\. Then the executor sent: clear widget all; clear log\n- The cases run one after another [^\n]*\n- Behind the last step of a case, before the next one begins, the executor clears dut0, dut1 with commands of its own\. /m);
  assert.match(told(ran(steps)).text, /^At the end the program undid the configuration: widget off\n- The cases run one after another [^\n]*\n- A check reads /m);
});

test('a run whose plan cannot be read says so, and one whose sessions do not fit its plan', () => {
  const run = ran([READ]);
  assert.match(told({ ...run, record: { ...run.record, deviceEvidence: null } }).text, /The sessions do not fit this plan: what no line here shows of an output stands in the files named below\. A step has the number/);
  assert.match(told(run).text, /What a step printed stands here whole, and a step with nothing under it printed nothing, unless a line/);
  run.record.plan = null;
  assert.match(told(run).text, /^The plan of this run cannot be read here, so its steps are not told\.$/m);
});

test('the computed facts call a step by the name and the second it has in the list of the steps, without those the program added', () => {
  const run = ran([{ call: 'host1.shell', line: HOST_WIDTH_LINE, reply: [], at: 1 }, { ...READ, at: 4, checks: [] }, { ...READ, at: 9 }]), calls = [{ number: '[2]', at: 40, command: 'show widget' }, { number: '[3]', at: 90, command: 'show widget' }];
  run.packet.divided_replies = [{ kind: 'computed', call: 'dut0.enable', command: 'show widget', calls, checks: [{ ids: ['F1'], in: ['[2]'] }] }];
  const { text } = told(run);
  assert.match(text, /^1 {2}3 s {2}dut0\.enable: show widget$[^]*^2 {2}8 s {2}dut0\.enable: show widget$/m);
  assert.match(text, /\n- "w1 {2}up": replies to dut0\.enable\n {5}3 s {2}step 1 {2}has it {6}show widget\n {5}8 s {2}step 2 {2}has it not {2}show widget\n/);
});

test('an earlier round is one line, with what its analysis proposed and what the plan of this run changed after it', () => {
  const before = ran([{ call: 'dut0.config', line: 'widget on "w1"', reply: [], at: 3 }, READ]), run = ran([{ call: 'dut0.config', line: 'widget on "w1" fast', reply: [], at: 3 }, READ]);
  const record: PriorRoundRecord = { ...before.record, round: 1, planSource: 'rework-2/prior-plans/00.json', attribution: { round: 1, sourceFile: 'n', confidence: 'hypothesis', judged: '未通过', cause: '缺少参数', remedy: '加上 fast', evidenceQuotes: [] } };
  const { text } = told(run, { rounds: [record], logs: [before.log] });
  assert.match(text, /^- Round 1: fail; not found after `show widget`: "w1 {2}up"\. The analysis then: 缺少参数 \[plan rework-2\/prior-plans\/00\.json, log round\/returns-1\/j\/log\.txt\]$/m);
  assert.match(text, /^The analysis of round 1 proposed \(a model's judgement that nobody has confirmed\): 加上 fast\nWhat the plan of this run changed against that of round 1, its checks aside:\n {2}~ changed: .*widget on \\"w1\\""\) {2}==> {2}.*widget on \\"w1\\" fast/m);
  assert.match(told(before, { rounds: [record], logs: [before.log] }).text, /^The plan of this run is that of round 1, unchanged\.$/m);
});

test('a comparison of two plans calls a step by the name it has in the list, and no other number stands in it', () => {
  const steps = (width: boolean, line: string): Step[] => [...(width ? [READ_LOG(HOST_WIDTH_LINE, [], 1)] : []), READ_LOG('echo a', ['a'], 2), { call: 'dut0.config', line, reply: [], at: 3 }, READ];
  const before = ran(steps(false, 'widget on "w1"')), run = ran([...steps(true, 'widget on "w1" fast'), READ_LOG('echo b', ['b'], 12)]), { text } = told(run, { rounds: [{ ...before.record, round: 1 }], logs: [before.log] });
  assert.match(text, /^ {2}~ changed: dut0\.config\(.*\) {2}==> {2}step 2: dut0\.config\(.* fast.*$/m);
  assert.match(text, /^ {2}\+ added: step 4: host1\.shell\("echo b"\)/m);
  assert.equal(changeLine('~ moved: [30] host1.shell("cat x")  ==>  [block 2]', [{ own: 'one' }, { own: 'two' }] as never), '~ moved: host1.shell("cat x")  ==>  step two');
  assert.equal(changeLine('- removed: [2-4] host1.shell(write /tmp/a)', []), '- removed: host1.shell(write /tmp/a)');
});

test('a run that cannot be read is said to be missing, with the reason', () => {
  const { text, files } = told(null, { skipped: 'no index.json' });
  assert.ok(text.includes('## The run\nNot attached: no index.json.') && text.includes('- a2, expected result: 显示 w1  up'));
  assert.deepEqual(files, []);
});

test('what the program computed begins with the runs of the very plan, and has one heading whatever of it there is', () => {
  const ofPlan = ['### The runs of this very plan', 'This very plan has run once on this build, in this run.'], heads = (over: Partial<AnalystTaskInput>): string[] => told(null, over).text.split('\n').flatMap((line) => /^##+ (What the program computed|The runs of this very plan|What the plan asks of an output)/.exec(line)?.[1] ?? []), [head, runs, asks] = ['What the program computed', 'The runs of this very plan', 'What the plan asks of an output'];
  assert.deepEqual([heads({}), heads({ ofPlan }), heads({ tried: ['合成'] }), heads({ ofPlan, tried: ['合成'] })], [[], [head, runs], [head, asks], [head, runs, asks]]);
});

// The review of 3.46.0: writers, auditors and analysts had these facts, and whoever is asked for a fault of the plan had not (2026-12-25). What the executor does by itself looked like a missing step to him.
test('whoever is asked the last question on a plan has what the rules of the executor say of it, word for word, behind the run', () => {
  const fact = 'The executor makes the partition of a case before its first step.', input = { autoid: CASE, path: ['合成文档'], atoms: [], rulings: [], round: 2, limit: 3, brief: null, run: ran([{ call: 'dut0.cmd', line: 'show widget', reply: ['state down'], at: 1, checks: [{ text: 'state up', fails: true }] }]), rounds: [], logs: [], texts: 'round/analysis/00.texts', ofPlan: [], tried: [], said: [], specifications: [], left: [], before: [], files: [], workDir: '/work', scope: '', executorFacts: [fact] } as unknown as AnalystTaskInput;
  const { text } = renderPlanFaultTask(input, { lines: ['This plan ran once on this build. The run is told below.'], told: '## The run' });
  assert.ok(text.indexOf('## The run\n') > 0 && text.indexOf(`## What the rules of the executor say of it, word for word\n- ${fact}\n`) > text.indexOf('## The run\n'), text);
});

test('what the manual says of the commands of the case beneath other headings stands in the task of an analysis and in that of the last question, and nothing where there is none', () => {
  const elsewhere = ['- show widget: tree:aaaaaaaaaaaa/manual/widgets@444444444444\n  部件创建后默认停用。'], section = `## What the manual says of the commands of this case beneath other headings\n${elsewhere[0]}\n`;
  assert.ok(told(null, { elsewhere }).text.includes(section)); assert.ok(renderPlanFaultTask({ ...INPUT, run: null, elsewhere }, { lines: [], told: '' }).text.includes(section));
  assert.ok(!told(null).text.includes('beneath other headings') && !told(null, { elsewhere: [] }).text.includes('beneath other headings'));
});
