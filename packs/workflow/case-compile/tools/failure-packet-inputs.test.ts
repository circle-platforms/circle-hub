import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { makeFailurePacket, type FailurePacketBuilt } from './failure-packet-inputs.ts';
import { renderAnalystTask, type TextFile } from '../functions/analyst-task.ts';
import type { BriefKnowledge, BriefNode } from '../functions/authoring-brief.ts';
import { searchPattern } from '../functions/block-runtime.ts';
import { outputsOf } from '../functions/failure-packet.ts';
import { hostFileLines } from '../functions/generated/skills/command-tools/plan-lowering/host-file.ts';

const ITEM = 'doc-1:c-1', QUOTE = { reference: `src:${'1'.repeat(64)}/kityminder@1/n/e1`, text: '合成期望' }, PY = 'python3 <internal-path>';
const call = (object: string, method: string, args: string[], keywords: Record<string, unknown> = {}, description = '合成步骤') => ({ object, method, args, keywords, description });
const program = (name: string, lines: number) => ['import sys, wire', ...Array.from({ length: lines }, (_, n) => `print("${name} line ${n}")`)].join('\n') + '\n';
const planOf = (data: Record<string, unknown>, item = ITEM) => ({ item, handling: 'handled', slots: { plan: [{ text: '一句话概括这份计划', quotes: [], data: { bucket: 'bed-a', blocks: [], replacements: [], steps: [], expects: [], ...data } }] } });
const SCRIPTS = [{ name: 'client.py', purpose: '请求端：发一次请求', program: program('client', 20) }, { name: 'wire.py', purpose: '帧', program: 'def ask(a):\n    return "wire line"\n' }];
const STEPS = [call('dut0', 'exec', ['widget on "w1"'], {}, '开启'), call('bench', 'launch', ['host1', 'client.py', '192.0.2.1 80'], { timeout: 20 }, '请求一次')];
const EXPECTS = [{ text: 'STATUS 200', after: 2, quote: QUOTE }];
const LOG = ['####### step2: 开启', '192.0.2.1 - sends command in config: widget on "w1"', '####### step3: 请求一次', `host1 executes command: ${PY} run 1-9c12ab34 20 client.py 192.0.2.1 80`, '#### Fail Num 1: fail to find STATUS 200 in : ', 'STATUS 500'].map((line) => `2026-12-23 12:00:00 ${line}`).join('\n');

/** What the analysis of a run is told of it. */
const toldOf = ({ run }: FailurePacketBuilt): { text: string; files: TextFile[] } => renderAnalystTask({ autoid: '990000000000000001', path: ['合成'], atoms: [{ atom_id: 'a2', kind: 'expectation', text: '合成期望' }], rulings: [], round: 1, limit: 3, brief: null, run, rounds: [], logs: [], texts: 'round/analysis/00.texts', ofPlan: [], tried: [], said: [], specifications: [], left: [], before: [], files: [], workDir: '/work', scope: '' });
/** A work folder with the plan that ran and the returns of its round, and beside it the plans of other cases of the round. `row` is what the returns say of the case besides its log. */
async function packetOf(plan: unknown, options: { others?: Record<string, { plan: unknown; log: string }>; log?: string; session?: string; row?: Record<string, unknown> } = {}): Promise<{ text: string; files: TextFile[]; sameCheck: string[]; packet: FailurePacketBuilt['packet'] }> {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'cc-packet-')));
  const put = async (file: string, text: string) => { await mkdir(dirname(join(cwd, file)), { recursive: true }); await writeFile(join(cwd, file), text); };
  try {
    const cases = [{ item: ITEM, k: '00', plan, log: options.log ?? LOG }, ...Object.entries(options.others ?? {}).map(([item, given], at) => ({ item, k: `0${at + 1}`, ...given }))];
    for (const one of cases) { await put(`round/plans-1/${one.k}.json`, JSON.stringify(one.plan, null, 1)); await put(`round/returns-1/j/${one.k}/log.txt`, one.log); }
    if (options.session !== undefined) await put('round/returns-1/j/00/dut0.txt', options.session);
    await put('round/returns-1/index.json', JSON.stringify({ schema: 'device-returns@1', jobs: [{ job: 'j', plan_run: null, rows: cases.map((one) => ({ item: one.item, verdict: 'fail', log: `j/${one.k}/log.txt`, sessions: options.session !== undefined && one.item === ITEM ? { 'dut0.txt': 'j/00/dut0.txt' } : {}, syntax_rejected: [], execution_refused: [], ...(one.item === ITEM ? options.row : {}) })) }] }));
    const made = await makeFailurePacket({ cwd, returnsHint: 'round/returns-1', outPath: 'round/analysis/00.json', caseIds: new Set([ITEM]), round: 1, pack: 'case-compile@test', knowledge: null });
    assert.ok(!('skipped' in made), JSON.stringify(made).slice(0, 400));
    return { ...toldOf(made), sameCheck: made.packet.same_batch?.same_check ?? [], packet: made.packet };
  } finally { await rm(cwd, { recursive: true, force: true }); }
}
const times = (text: string, part: string): number => text.split(part).length - 1;

test('the run is told by the steps of its plan, with the text of the scripts behind a failed check once, and without the prose of the writer', async () => {
  const blocks = STEPS.map(({ description, ...rest }, at) => ({ id: `b${at + 1}`, kind: at ? 'OBSERVE_ASSERT' : 'CONFIG', description, call: rest, author_step_refs: ['a1'], ...(at ? { assertions: [{ id: 'a_status', output: 'b2', op: 'found', literal: 'STATUS 200', expectation: QUOTE.reference, criterion: 'c1', quote: QUOTE }] } : {}) }));
  for (const data of [{ steps: STEPS, expects: EXPECTS, scripts: SCRIPTS }, { blocks, scripts: SCRIPTS }]) {
    const { text } = await packetOf(planOf(data));
    for (const words of ['dut0.exec: widget on "w1"', 'bench.launch on host1: client.py 192.0.2.1 80', '    The text of client.py:\n       1  import sys, wire\n', 'print("client line 19")', 'return "wire line"', 'STATUS 200": FAILED']) assert.ok(text.includes(words), `${words}\n${text}`);
    assert.deepEqual([times(text, 'print("client line 7")'), times(text, 'return "wire line"')], [1, 1]);
    assert.doesNotMatch(text, /一句话概括这份计划|请求端：发一次请求|请求一次/, 'what the writer says of a step is its opinion of the step, not what ran');
  }
});

test('a failed check of the number beside a text is told in words, for the log prints the pattern of it', async () => {
  const check = { op: 'number_before' as const, text: '(s)', min: 45, max: 60 }, pattern = searchPattern(check);
  const { text } = await packetOf(planOf({ steps: STEPS, scripts: SCRIPTS, expects: [{ ...check, after: 2, quote: QUOTE }] }), { log: LOG.replace('STATUS 200', pattern).replace('STATUS 500', 'age 62(s)') });
  assert.match(text, /^- step 2, a number from 45 to 60 directly before "\(s\)": the output has 62 there \(log line 5\)$/m);
});

test('of a check that counts the material says how often the text stood in the output, also where only the session of the device has the whole of it', async () => {
  const rows = (count: number, name: string) => Array.from({ length: count }, (_, n) => `198.51.100.${n} -> 80(${name})  idle  ${n}(s)`), show = 'show widget links', named = '(w1)', count = 100;
  const steps = [call('dut0', 'exec', ['widget on "w1"'], {}, '开启'), call('dut0', 'exec', [show], {}, '查看')], check = { op: 'found_times' as const, count };
  const blocks = steps.map(({ description, ...rest }, at) => ({ id: `b${at + 1}`, kind: at ? 'OBSERVE_ASSERT' : 'CONFIG', description, call: rest, author_step_refs: ['a1'], ...(at ? { assertions: [{ id: 'many', output: 'b2', ...check, literal: named, expectation: QUOTE.reference, criterion: 'c1', quote: QUOTE }] } : {}) }));
  const log = ['(90000 characters before this line are left out)', '', '2026-12-23 12:00:09 ################# The failed check point num:   1   ####', '2026-12-23 12:00:09 #### Fail Num 1: fail to find \\(w1\\) 100 times'].join('\n');
  const session = ['', 'dut0# widget on "w1"', `dut0# ${show}`, 'Client  Widget', ...rows(99, 'w1'), ...rows(1, 'w2'), 'dut0# exit', 'dut0# '].join('\r\n');
  for (const data of [{ steps, expects: [{ ...check, text: named, after: 2, quote: QUOTE }] }, { blocks }]) {
    const { text } = await packetOf(planOf(data), { log, session });
    assert.match(text, /^- step (?:b2|2), "\(w1\)" 100 times: the output has it 99 times \(log line 4\)$/m);
    assert.match(text, /^ {4}check "\(w1\)" 100 times: FAILED$/m);
    assert.match((await packetOf(planOf(data), { log })).text, /^- step (?:b2|2), "\(w1\)" 100 times \(log line 4\)$/m);
  }
});

// What a check read stands in the log under it and in the session of its device. A conclusion can quote it from either, and the log of a long run comes back without the place where the check failed.
test('the packet has the lines of a session that a failed check was given, also where the log came back without that place, and none where the log does not say which of two steps it is', async () => {
  const show = 'show widget links', steps = [call('dut0', 'exec', ['widget on "w1"']), call('dut0', 'exec', [show]), call('dut0', 'exec', ['show widget'])], text = 'w1 idle', at = (...lines: string[]) => lines.map((line) => `2026-12-23 12:00:09 ${line}`), end = at('################# The failed check point num:   1   ####', `#### Fail Num 1: fail to find: ${text}`);
  const session = ['dut0# widget on "w1"', `dut0# ${show}`, 'Client  Widget', '198.51.100.1  w1 busy', 'dut0# show widget', 'w1 up', 'dut0# '].join('\r\n'), whole = [...at('####### step2: 开启', '192.0.2.1 - sends command in config: widget on "w1"', '####### step3: 查看', `192.0.2.1 - sends command in enable: ${show}`, `#### Fail Num 1: fail to find ${text} in : `, show, 'Client  Widget', '198.51.100.1  w1 busy', 'dut0#', '####### step5: 再查看', '192.0.2.1 - sends command in enable: show widget'), ...end];
  const packet = async (log: readonly string[], checks: readonly number[]) => (await packetOf(planOf({ steps, expects: checks.map((after) => ({ text, after, quote: QUOTE })) }), { log: log.join('\n'), session })).packet, cut = ['(90000 characters before this line are left out)', '', ...end];
  for (const log of [whole, cut]) {
    const one = await packet(log, [2]);
    assert.deepEqual(one.failed_checks.map(({ read }) => read), [{ excerpt: 'dut0', from_line: 3, to_line: 4 }]);
    assert.equal(outputsOf(one).at(-1), 'Client  Widget\r\n198.51.100.1  w1 busy');
  }
  assert.deepEqual([(await packet(cut, [2, 3])).failed_checks[0]!.read, (await packet(whole, [2, 3])).failed_checks[0]!.read?.from_line], [undefined, 3], 'the step that the log names');
});

test('every call of the plan that ran has the second at which it began by the log, in a plan of steps and in one of blocks', async () => {
  const log = LOG.split('\n').map((line, i) => i < 2 ? line : line.replace('12:00:00', '12:00:07')).join('\n'), blocks = STEPS.map(({ description, ...rest }, at) => ({ id: `b${at + 1}`, kind: 'STEP', description, call: rest }));
  for (const data of [{ steps: STEPS, expects: EXPECTS, scripts: SCRIPTS }, { blocks, scripts: SCRIPTS }]) {
    const { text } = await packetOf(planOf(data), { log });
    assert.match(text, /^\S+ {2}0 s {2}dut0\.exec: widget on "w1"$[\s\S]*^\S+ {2}7 s {2}bench\.launch on host1: client\.py/m);
    assert.match(text, /The seconds count from the first step that has one\./);
  }
});

test('a verdict without a failed check says what it rests on, and the commands the device did not take are told with whether anybody looked for them', async () => {
  const quiet = '2026-12-23 12:00:00 ####### step2: 开启\n2026-12-23 12:00:00 ################# The failed check point num:   0   ####', plan = planOf({ steps: STEPS, scripts: SCRIPTS });
  const said = async (row: Record<string, unknown>, log = quiet) => { const { text } = await packetOf(plan, { log, row }), run = text.slice(text.indexOf('## The run:'), text.indexOf('\n\n', text.indexOf('## The run:'))).split('\n').slice(1); return { basis: /^What the returns say of this verdict: (.*)\.$/.exec(run[0] ?? '')?.[1], taken: run.filter((line) => line.startsWith('- ')), ...(run[0]?.startsWith('What came back does not say what this verdict rests on') ? { open: true } : {}) }; };
  const refusal = { command: 'widget on "w1"', reply: ['no room'], session: 'dut0.txt', names: [{ chars: 71, in: 'command', head: 'wwww', tail: 'xxxx' }] };
  assert.deepEqual(await said({}), { basis: undefined, taken: [], open: true });
  // A managed run: its log has the digests of the lines of the framework, and marks no check.
  const digests = ['#######   begin case: 990000000000000001', `framework bytes=258 sha256=${'a'.repeat(64)}`, '#######   end case: 990000000000000001', ''].join('\n');
  assert.deepEqual(await said({ execution_contexts: { checked: true }, runner_verdict: 'fail' }, digests), { basis: undefined, taken: [], open: true });
  // Where the executor stopped in the middle there is no receipt, and the Hub gives its records of the commands it had begun.
  const began = { command_sha256: createHash('sha256').update('widget on "w1"').digest('hex'), started_sha256: 'b'.repeat(64) }, sent = { sent_sha256: 'c'.repeat(64) }, stopped = async (...progress: unknown[]) => (await said({ verdict: 'inconc', execution_contexts: { checked: false, progress } }, digests)).basis;
  assert.match((await stopped(began))!, /is that of step 1, which was not sent$/);
  assert.match((await stopped({ ...began, ...sent }))!, /is that of step 1, which was sent, with no record of its end$/);
  assert.match((await stopped({ ...began, ...sent, restored_sha256: 'd'.repeat(64) }))!, /is that of step 1, which was sent and came to its end$/);
  assert.match((await stopped())!, /has none of this case$/);
  assert.equal(await stopped({ ...began, command_sha256: 'e'.repeat(64) }), undefined, 'the records are not of this plan');
  assert.deepEqual(await said({ execution_refused: [refusal] }), { basis: 'the device rejected or refused 1 command(s), listed below', taken: ['- The device refused: widget on "w1" (it said no room)', '- In the command of widget on "w1" a name has 71 characters: wwww...xxxx'] });
  assert.equal((await said({ execution_contexts: { checked: true, observed: 'fail' } })).basis, 'the criteria the plan binds do not hold as the executor measured them, by its records in the sessions below; the partition and the identity of every managed step were proved');
  assert.equal((await said({ verdict: 'inconc', pass_review: { where: 'log.txt', line: 'Traceback' }, misread: ['STATUS 200'] })).basis, 'the executor reported pass, and its log has a marker of a failure: Traceback; the executor reported pass, and a check that passed was given the reply to another command: STATUS 200');
  assert.match((await said({ syntax_rejected: undefined, execution_refused: undefined })).taken.join('\n'), /Rejected and refused commands: Not known: no device session of this case was returned/);
  assert.match((await said({ execution_refused: undefined })).taken.join('\n'), /No rejected line\. Whether a command was refused is not known/);
});

test('a script that is too long for the task, or that no failed check read, is named by the file the program writes it to; a file sent in parts is one step', async () => {
  const sent = hostFileLines('/tmp/peer.py', program('peer', 3000)), steps = [...sent.map((line) => call('host1', 'shell', [line])), ...STEPS], long = program('client', 900);
  const { text, files } = await packetOf(planOf({ steps, expects: [{ ...EXPECTS[0]!, after: steps.length }], scripts: [{ ...SCRIPTS[0]!, program: long }, SCRIPTS[1]!] }));
  assert.ok(sent.length > 20 && text.length < 6_000, `${sent.length} parts, ${text.length} characters`);
  assert.ok(!/[A-Za-z0-9+/=]{300}/.test(text));
  assert.deepEqual(files.map((one) => one.path), ['round/analysis/00.texts/peer.py', 'round/analysis/00.texts/client.py']);
  assert.deepEqual(files.map((one) => one.text.trimEnd()), [program('peer', 3000).trimEnd(), long.trimEnd()]);
  for (const { path } of files) assert.equal(times(text, path), 1, path);
  assert.ok(text.includes('return "wire line"') && !text.includes('print("client line 0")'));
  assert.equal(text.split('\n').filter((line) => line.includes('/tmp/peer.py') && line.includes('host1.shell')).length, 1);
});

/** A command tree of two commands, as a run locks it. */
const node = (path: string, children: string[], statement?: string): [string, BriefNode] => [path, { path, children: children.map((name) => ({ name, path: `${path}/${name}` })), entries: statement === undefined ? [] : [{ statement, reference: `tree:${'a'.repeat(64)}${path}@${'b'.repeat(64)}` }] }];
const KNOWLEDGE: BriefKnowledge = { root: 'a'.repeat(64), lines: new Map(), nodes: new Map([node('/commands', ['show', 'widget']), node('/commands/show', ['widget']), node('/commands/show/widget', [], 'show widget [name]'), node('/commands/widget', ['on']), node('/commands/widget/on', [], 'widget on <name>')]) };

test('the cases of all batches of the round whose checks read the same device command are named, with those that passed; the device names a case by its autoid and a plan by the item of its run', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'cc-packet-')));
  const put = async (file: string, value: unknown) => { await mkdir(dirname(join(cwd, file)), { recursive: true }); await writeFile(join(cwd, file), typeof value === 'string' ? value : JSON.stringify(value)); };
  const plan = (item: string, name: string, text: string) => planOf({ steps: [call('dut0', 'exec', [`widget on "${name}"`], {}, '开启'), call('dut0', 'exec', [`show widget "${name}"`], {}, '查看')], expects: [{ text, after: 2, quote: QUOTE }] }, item);
  const log = (name: string, text: string) => ['####### step3: 查看', `192.0.2.1 - sends command in config: show widget "${name}"`, `#### Fail Num 1: fail to find ${text} in : `, 'idle'].map((line) => `2026-12-23 12:00:00 ${line}`).join('\n');
  try {
    const cases = [['00', 'w1', 'fail', 'returns-1'], ['01', 'w2', 'fail', 'returns-1-b2'], ['02', 'w3', 'pass', 'returns-1-b2'], ['03', 'w4', 'pass', 'returns-1']] as const;
    // The round merged its plans twice. Since then every case has another plan, which says nothing of this run.
    for (const [k, name, , dir] of cases) { await put(`round/plans-2/${k}.json`, plan(`doc-1:c-${k}`, name, `up ${name}`)); await put(`round/plans-1/${k}.json`, plan(`doc-1:c-${k}`, name, 'before')); await put(`cases/${k}/ready/${k}.json`, planOf({ steps: [call('dut0', 'exec', ['widget on "later"'])], expects: [] }, `doc-1:c-${k}`)); await put(`round/${dir}/j/${k}/log.txt`, log(name, `up ${name}`)); }
    for (const dir of ['returns-1', 'returns-1-b2']) await put(`round/${dir}/index.json`, { schema: 'device-returns@1', jobs: [{ job: 'j', plan_run: null, rows: cases.filter((one) => one[3] === dir).map(([k, , verdict]) => ({ item: `9000${k}`, verdict, log: `j/${k}/log.txt`, sessions: {}, syntax_rejected: [], execution_refused: [] })) }] });
    await put('round/plan-run/run.json', { items: cases.map(([k]) => ({ id: `doc-1:c-${k}`, fields: { autoid: `9000${k}` } })) });
    const make = () => makeFailurePacket({ cwd, returnsHint: 'round/returns-1', outPath: 'round/analysis/00.json', caseIds: new Set(['900000', 'doc-1:c-00']), round: 1, pack: 'case-compile@test', knowledge: KNOWLEDGE });
    const made = await make();
    assert.ok(!('skipped' in made), JSON.stringify(made).slice(0, 400));
    assert.deepEqual(made.packet.same_command, [{ kind: 'computed', command: 'show widget', failed: [{ case: '900001', log: 'round/returns-1-b2/j/01/log.txt' }], passed: [{ case: '900003', log: 'round/returns-1/j/03/log.txt' }, { case: '900002', log: 'round/returns-1-b2/j/02/log.txt' }] }]);
    assert.match(toldOf(made).text, /- Over the batches of this round that are back, a failed check reads `show widget` in 1 other case\(s\), 900001 \(round\/returns-1-b2\/j\/01\/log\.txt\); a check that held reads it in 2 that passed, 900003/);
    assert.deepEqual(made.packet.commands.map((one) => one.path), ['/commands/widget/on', '/commands/show/widget'], 'a plan of steps gets the entries of its commands as a plan of blocks does');
    assert.deepEqual([made.run.record.planSource, toldOf(made).text.includes('widget on "w1"'), /"(?:later|before)"/.test(toldOf(made).text)], ['round/plans-2/00.json', true, false]);
    // A test host has commands of the same names, which are none of the device.
    await put('round/plan-run/sources/profile.json', { allowed: [{ object: 'dut0', method: 'exec', parameters: { line: 'host_shell' } }] });
    const typed = await make();
    assert.ok(!('skipped' in typed));
    assert.deepEqual([typed.packet.commands.map((one) => one.path), typed.packet.same_command], [[], undefined]);
    // A run record that is cut off or empty costs the comparison its names, and not the task.
    for (const broken of ['{"items": [', '', 'null']) { await put('round/plan-run/run.json', broken); assert.ok(!('skipped' in await make()), JSON.stringify(broken)); }
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test('the replies to a command that only reads are taken from the session of the device: those that differ in what a check looks for, up to the next call that may change a device, and without those it rejected', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'cc-packet-')));
  const put = async (file: string, value: unknown) => { await mkdir(dirname(join(cwd, file)), { recursive: true }); await writeFile(join(cwd, file), typeof value === 'string' ? value : JSON.stringify(value)); };
  const lines = ['widget on "w1"', 'show widget', 'show widget 100', 'show widget 9 9', 'show widget "w1"', 'widget on "w2"', 'show widget'], row = 'w1  up  11(s)';
  const replies = [[], ['name  state'], ['name  state', row], ['              ^'], ['name  state'], [], ['name  state', row]];
  const session = (from = 0): string => [...lines.flatMap((line, at) => (at < from ? [] : [`DUT#${line}`, ...replies[at]!])), 'DUT#'].join('\n');
  const log = ['00 #######   step3: 读一', '04 #######   step6: 读四', '04 192.0.2.1 - sends command in enable: show widget "w1"', '04 #### Fail Num 1: fail to find w1  up in : ', '04 name  state'].map((line) => `2026-12-23 12:00:${line}`).join('\n');
  try {
    await put('round/plans-1/00.json', planOf({ steps: lines.map((line, at) => call('dut0', 'exec', [line], {}, `读${'零一二三四五六'[at]}`)), expects: [{ text: 'w1  up', after: 5, quote: QUOTE }] }));
    await put('round/returns-1/j/00/log.txt', log);
    await put('round/returns-1/index.json', { schema: 'device-returns@1', jobs: [{ job: 'j', plan_run: 'run_x', rows: [{ item: ITEM, verdict: 'fail', log: 'j/00/log.txt', sessions: { 'dut0.txt': 'j/00/dut0.txt' }, syntax_rejected: [{ command: 'show widget 9 9', session: 'dut0.txt' }], execution_refused: [] }] }] });
    await put('round/plan-run/run.json', { items: [], command_policy: { schema: 'command-policy@1', inverse_rules: [], read_only: ['/commands/show'] } });
    const made = async (text: string) => { await put('round/returns-1/j/00/dut0.txt', text); const one = await makeFailurePacket({ cwd, returnsHint: 'round/returns-1', outPath: 'round/analysis/00.json', caseIds: new Set([ITEM]), round: 1, pack: 'case-compile@test', knowledge: KNOWLEDGE }); assert.ok(!('skipped' in one), JSON.stringify(one).slice(0, 300)); return one; };
    const whole = await made(session());
    assert.deepEqual(whole.packet.divided_replies, [{ kind: 'computed', call: 'dut0.exec', command: 'show widget', calls: [{ number: '[2]', at: 0, command: 'show widget' }, { number: '[3]', command: 'show widget 100' }, { number: '[5]', at: 4, command: 'show widget "w1"' }], checks: [{ ids: ['F1'], in: ['[3]'] }] }]);
    assert.match(toldOf(whole).text, /- "w1 {2}up": replies to dut0\.exec\n {5}0 s  step 2  has it not  show widget\n {10}step 3  has it      show widget 100\n {5}4 s  step 5  has it not  show widget "w1"\n/);
    // The plan run of a compile before the policy, and a session that came back without its beginning.
    assert.match(toldOf(await made(session(2))).text, /step 2  not known   show widget\n {10}step 3  has it      show widget 100\n/);
    await put('round/plan-run/run.json', { items: [] });
    assert.equal((await made(session())).packet.divided_replies, undefined, 'what only reads is not known');
    // What may stand between two reads of one state: a wait, a shell command of a host, the choice of a cell. A call that brings a file to the device has no command to be read.
    await put('round/plan-run/run.json', { items: [], command_policy: { schema: 'command-policy@1', inverse_rules: [], read_only: ['/commands/show'] } });
    await put('round/plan-run/sources/profile.json', { allowed: [{ object: 'dut0', method: 'exec', parameters: { line: 'device_cli' } }, { object: 'dut0', method: 'pick', parameters: { output: 'cell_source', row: 'cell_selection' } }, { object: 'dut0', method: 'bring', parameters: { file: 'ssl_material' } }, { object: 'clock', method: 'wait', parameters: { seconds: 'wait' } }, { object: 'host1', method: 'shell', parameters: { line: 'host_shell' } }] });
    const between = async (...steps: Array<ReturnType<typeof call>>): Promise<string[] | undefined> => {
      await put('round/plans-1/00.json', planOf({ steps: [call('dut0', 'exec', ['show widget "w1"'], {}, '读四'), ...steps, call('dut0', 'exec', ['show widget 100'], {}, '再读')], expects: [{ text: 'w1  up', after: 1, quote: QUOTE }] }));
      return (await made(['DUT#show widget "w1"', 'name  state', 'DUT#show widget 100', 'name  state', row, 'DUT#'].join('\n'))).packet.divided_replies?.flatMap((one) => one.checks.flatMap((check) => check.in));
    };
    assert.deepEqual(await between(call('clock', 'wait', ['3']), call('host1', 'shell', ['curl -s http://192.0.2.1/']), call('dut0', 'pick', [], { row: 1 })), ['[5]']);
    assert.equal(await between(call('dut0', 'bring', [], { file: 'one.pem' })), undefined);
    assert.equal(await between(call('dut0', 'exec', ['widget on "w2"'])), undefined);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test('another case of the batch has the same check when the same call of it misses the same text', async () => {
  const other = (first: string, script: string) => ({ plan: planOf({ steps: [call('dut0', 'exec', [first], {}, '开启'), call('bench', 'launch', ['host1', script, '192.0.2.9 80'], {}, '请求一次')], expects: EXPECTS, scripts: [{ ...SCRIPTS[0]!, name: script }, SCRIPTS[1]!] }, ''), log: LOG.replaceAll('client.py', script) });
  const others = { 'doc-1:c-2': other('widget on "w2"', 'client.py'), 'doc-1:c-3': other('widget on "w3"', 'other.py') };
  for (const [item, one] of Object.entries(others)) (one.plan as { item: string }).item = item;
  assert.deepEqual((await packetOf(planOf({ steps: STEPS, expects: EXPECTS, scripts: SCRIPTS }), { others })).sameCheck, ['doc-1:c-2']);
});
