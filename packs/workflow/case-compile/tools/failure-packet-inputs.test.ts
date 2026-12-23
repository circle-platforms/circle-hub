import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { makeFailurePacket } from './failure-packet-inputs.ts';
import type { BriefKnowledge, BriefNode } from '../functions/authoring-brief.ts';
import { searchPattern } from '../functions/block-runtime.ts';
import { analyzeRoundHistory, parsePriorPlanSnapshot, renderPriorRoundsMarkdown, type PriorRoundRecord } from '../functions/rework-history.ts';
import { hostFileLines } from '../functions/generated/skills/command-tools/plan-lowering/host-file.ts';

const ITEM = 'doc-1:c-1', QUOTE = { reference: `src:${'1'.repeat(64)}/kityminder@1/n/e1`, text: '合成期望' }, PY = 'python3 <internal-path>';
const call = (object: string, method: string, args: string[], keywords: Record<string, unknown> = {}, description = '合成步骤') => ({ object, method, args, keywords, description });
const program = (name: string, lines: number) => ['import sys, wire', ...Array.from({ length: lines }, (_, n) => `print("${name} line ${n}")`)].join('\n') + '\n';
const planOf = (data: Record<string, unknown>, item = ITEM) => ({ item, handling: 'handled', slots: { plan: [{ text: '一句话概括这份计划', quotes: [], data: { bucket: 'bed-a', blocks: [], replacements: [], steps: [], expects: [], ...data } }] } });
const SCRIPTS = [{ name: 'client.py', purpose: '请求端：发一次请求', program: program('client', 20) }, { name: 'wire.py', purpose: '帧', program: 'def ask(a):\n    return "wire line"\n' }];
const STEPS = [call('dut0', 'exec', ['widget on "w1"'], {}, '开启'), call('bench', 'launch', ['host1', 'client.py', '192.0.2.1 80'], { timeout: 20 }, '请求一次')];
const EXPECTS = [{ text: 'STATUS 200', after: 2, quote: QUOTE }];
const LOG = ['####### step2: 开启', '192.0.2.1 - sends command in config: widget on "w1"', '####### step3: 请求一次', `host1 executes command: ${PY} run 1-9c12ab34 20 client.py 192.0.2.1 80`, '#### Fail Num 1: fail to find STATUS 200 in : ', 'STATUS 500'].map((line) => `2026-12-23 12:00:00 ${line}`).join('\n');

/** A work folder with the plan that ran and the returns of its round, and beside it the plans of other cases of the round. `row` is what the returns say of the case besides its log. */
async function packetOf(plan: unknown, options: { others?: Record<string, { plan: unknown; log: string }>; priorRounds?: PriorRoundRecord[]; log?: string; session?: string; row?: Record<string, unknown> } = {}): Promise<{ rendered: string; plan: string; sameCheck: string[] }> {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'cc-packet-')));
  const put = async (file: string, text: string) => { await mkdir(dirname(join(cwd, file)), { recursive: true }); await writeFile(join(cwd, file), text); };
  try {
    const cases = [{ item: ITEM, k: '00', plan, log: options.log ?? LOG }, ...Object.entries(options.others ?? {}).map(([item, given], at) => ({ item, k: `0${at + 1}`, ...given }))];
    for (const one of cases) { await put(`cases/${one.k}/ready/${one.k}.json`, JSON.stringify(one.plan, null, 1)); await put(`round/returns-1/j/${one.k}/log.txt`, one.log); }
    if (options.session !== undefined) await put('round/returns-1/j/00/dut0.txt', options.session);
    await put('round/returns-1/index.json', JSON.stringify({ schema: 'device-returns@1', jobs: [{ job: 'j', plan_run: null, rows: cases.map((one) => ({ item: one.item, verdict: 'fail', log: `j/${one.k}/log.txt`, sessions: options.session !== undefined && one.item === ITEM ? { 'dut0.txt': 'j/00/dut0.txt' } : {}, syntax_rejected: [], execution_refused: [], ...(one.item === ITEM ? options.row : {}) })) }] }));
    const made = await makeFailurePacket({ cwd, returnsHint: 'round/returns-1', outPath: 'round/analysis/00.json', caseIds: new Set([ITEM]), round: 1, pack: 'case-compile@test', knowledge: null, ...(options.priorRounds ? { priorRounds: options.priorRounds } : {}) });
    assert.ok(!('skipped' in made), JSON.stringify(made).slice(0, 400));
    const at = made.rendered.indexOf('### The plan that ran'), end = made.rendered.indexOf('\n### ', at + 1);
    return { rendered: made.rendered, plan: made.rendered.slice(at, end < 0 ? undefined : end), sameCheck: made.packet.same_batch?.same_check ?? [] };
  } finally { await rm(cwd, { recursive: true, force: true }); }
}
const times = (text: string, part: string): number => text.split(part).length - 1;

test('the plan that ran is given with its calls, the text of what its scripts do, what it expects and the words of its writer', async () => {
  const blocks = STEPS.map(({ description, ...rest }, at) => ({ id: `b${at + 1}`, kind: at ? 'OBSERVE_ASSERT' : 'CONFIG', description, call: rest, author_step_refs: ['a1'], ...(at ? { assertions: [{ id: 'a_status', output: 'b2', op: 'found', literal: 'STATUS 200', expectation: QUOTE.reference, criterion: 'c1', quote: QUOTE }] } : {}) }));
  for (const data of [{ steps: STEPS, expects: EXPECTS, scripts: SCRIPTS }, { blocks, scripts: SCRIPTS }]) {
    const { plan, rendered } = await packetOf(planOf(data));
    for (const words of ['一句话概括这份计划', 'widget on', 'bench.launch', 'host1', '192.0.2.1 80', '请求端：发一次请求', 'print("client line 19")', 'return "wire line"', 'STATUS 200']) assert.ok(plan.includes(words), `${words}\n${plan}`);
    assert.deepEqual([times(plan, 'print("client line 7")'), times(plan, 'return "wire line"')], [1, 1]);
    if (!('blocks' in data)) assert.match(rendered, /reads the output of \[2\]: bench\.launch on host1: client\.py 192\.0\.2\.1 80/);
  }
});

test('a failed check of the number beside a text is told in words, for the log prints the pattern of it', async () => {
  const check = { op: 'number_before' as const, text: '(s)', min: 45, max: 60 }, pattern = searchPattern(check);
  const { rendered } = await packetOf(planOf({ steps: STEPS, scripts: SCRIPTS, expects: [{ ...check, after: 2, quote: QUOTE }] }), { log: LOG.replace('STATUS 200', pattern).replace('STATUS 500', 'age 62(s)') });
  assert.match(rendered, /^F1 .*expected_text_missing: a number from 45 to 60 directly before "\(s\)"; the output has 62 there .*\n.*reads the output of.*bench\.launch on host1/m);
});

test('of a check that counts the material says how often the text stood in the output, also where only the session of the device has the whole of it', async () => {
  const rows = (count: number, name: string) => Array.from({ length: count }, (_, n) => `198.51.100.${n} -> 80(${name})  idle  ${n}(s)`), show = 'show widget links', named = '(w1)', count = 100;
  const steps = [call('dut0', 'exec', ['widget on "w1"'], {}, '开启'), call('dut0', 'exec', [show], {}, '查看')], check = { op: 'found_times' as const, count };
  const blocks = steps.map(({ description, ...rest }, at) => ({ id: `b${at + 1}`, kind: at ? 'OBSERVE_ASSERT' : 'CONFIG', description, call: rest, author_step_refs: ['a1'], ...(at ? { assertions: [{ id: 'many', output: 'b2', ...check, literal: named, expectation: QUOTE.reference, criterion: 'c1', quote: QUOTE }] } : {}) }));
  const log = ['(90000 characters before this line are left out)', '', '2026-12-23 12:00:09 ################# The failed check point num:   1   ####', '2026-12-23 12:00:09 #### Fail Num 1: fail to find \\(w1\\) 100 times'].join('\n');
  const session = ['', 'dut0# widget on "w1"', `dut0# ${show}`, 'Client  Widget', ...rows(99, 'w1'), ...rows(1, 'w2'), 'dut0# exit', 'dut0# '].join('\r\n');
  for (const data of [{ steps, expects: [{ ...check, text: named, after: 2, quote: QUOTE }] }, { blocks }]) {
    const { rendered } = await packetOf(planOf(data), { log, session });
    assert.match(rendered, /^F1 {2}expected_count_differs: \(w1\) 100 times; the output has it 99 times {2}\(line 4 of E1\)\n {4}reads the output of \[(?:block )?2\]: dut0\.exec: show widget links$/m);
    assert.match((await packetOf(planOf(data), { log })).rendered, /^F1 {2}expected_count_differs: \(w1\) 100 times {2}\(line 4 of E1\)$/m);
  }
});

test('every call of the plan that ran has the second at which it began by the log, in a plan of steps and in one of blocks', async () => {
  const log = LOG.replace('12:00:00 ####### step3', '12:00:07 ####### step3'), blocks = STEPS.map(({ description, ...rest }, at) => ({ id: `b${at + 1}`, kind: 'STEP', description, call: rest }));
  for (const data of [{ steps: STEPS, expects: EXPECTS, scripts: SCRIPTS }, { blocks, scripts: SCRIPTS }]) {
    const { plan } = await packetOf(planOf(data), { log }), calls = plan.split('\n').filter((line) => / at \d+ s /.test(line));
    assert.equal(calls.length, 2, plan);
    assert.ok(/ at 0 s .*widget on/.test(calls[0]!) && / at 7 s .*bench\.launch/.test(calls[1]!), plan);
    assert.match(plan, /"at N s" is when a call began by the log, counted from the first call that is in it/);
    assert.doesNotMatch((await packetOf(planOf(data))).plan, /at \d+ s |at N s/, 'a log whose steps all have one second gives no time');
  }
});

test('a verdict without a failed check says what it rests on, and the commands the device did not take are told with whether anybody looked for them', async () => {
  const quiet = '2026-12-23 12:00:00 ####### step2: 开启\n2026-12-23 12:00:00 ################# The failed check point num:   0   ####', plan = planOf({ steps: STEPS, scripts: SCRIPTS });
  const said = async (row: Record<string, unknown>) => { const { rendered } = await packetOf(plan, { log: quiet, row }); return { basis: /What the returns say of this verdict: (.*)\./.exec(rendered)?.[1], taken: /### Commands the device rejected or refused\n([\s\S]*?)\n\n### /.exec(rendered)![1] }; };
  const refusal = { command: 'widget on "w1"', reply: ['no room'], session: 'dut0.txt', names: [{ chars: 71, in: 'command', head: 'wwww', tail: 'xxxx' }] };
  assert.deepEqual(await said({}), { basis: undefined, taken: 'None.' });
  assert.deepEqual(await said({ execution_refused: [refusal] }), { basis: 'the device rejected or refused 1 command(s), listed below', taken: '- execution_refused on dut0.txt: widget on "w1"\n    reply: no room\n    a name of 71 characters in the command: wwww...xxxx' });
  assert.equal((await said({ execution_contexts: { checked: true, observed: 'fail' } })).basis, 'the criteria the plan binds do not hold as the executor measured them, by its records in the sessions below; the partition and the identity of every managed step were proved');
  assert.equal((await said({ verdict: 'inconc', pass_review: { where: 'log.txt', line: 'Traceback' }, misread: ['STATUS 200'] })).basis, 'the executor reported pass, and its log has a marker of a failure: Traceback; the executor reported pass, and a check that passed was given the reply to another command: STATUS 200');
  assert.match((await said({ syntax_rejected: undefined, execution_refused: undefined })).taken!, /^Not known: no device session of this case was returned/);
  assert.match((await said({ execution_refused: undefined })).taken!, /^No rejected line\. Whether a command was refused is not known/);
});

test('a plan that is too long for the packet keeps every call and says what of its texts is left out; a file sent in parts is one call', async () => {
  const sent = hostFileLines('/tmp/peer.py', program('peer', 3000)), steps = [...sent.map((line) => call('host1', 'shell', [line])), ...STEPS];
  const { plan } = await packetOf(planOf({ steps, expects: [{ ...EXPECTS[0]!, after: steps.length }], scripts: [{ ...SCRIPTS[0]!, program: program('client', 900) }, SCRIPTS[1]!] }));
  assert.ok(sent.length > 20 && plan.length < 45_000, `${sent.length} parts, ${plan.length} characters`);
  assert.ok(!/[A-Za-z0-9+/=]{300}/.test(plan));
  for (const words of ['/tmp/peer.py', 'print("peer line 0")', 'print("client line 0")', 'print("client line 899")', 'widget on', 'bench.launch', 'STATUS 200', 'left out']) assert.ok(plan.includes(words), words);
  assert.equal(plan.split('\n').filter((line) => line.includes('/tmp/peer.py') && line.includes('host1.shell')).length, 1);
});

test('a text the history of the same task gives in full is named in the packet and not given again', async () => {
  const data = { steps: STEPS, expects: EXPECTS, scripts: SCRIPTS }, changed = { ...data, scripts: [SCRIPTS[0]!, { ...SCRIPTS[1]!, program: 'def ask(a):\n    return "another line"\n' }] };
  const prior = (plan: unknown): PriorRoundRecord => ({ round: 1, planSource: 'rework-2/prior-plans/00.json', plan: parsePriorPlanSnapshot(plan, new Set([ITEM])), deviceEvidence: null, gateRefusals: [], errorSignatures: [], attribution: null });
  const task = async (maxChars: number) => {
    const rounds = [prior(planOf(data))], history = renderPriorRoundsMarkdown({ caseRef: ITEM, currentRound: 2, rounds, streak: analyzeRoundHistory({ currentRound: 2, rounds }), maxChars });
    return { history, packet: (await packetOf(planOf(changed), { priorRounds: rounds })).plan };
  };
  const long = await task(0), text = long.history + long.packet;
  assert.deepEqual([times(text, 'print("client line 7")'), times(text, 'return "wire line"'), times(text, 'return "another line"')], [1, 1, 1], text);
  assert.ok(long.packet.includes('client.py') && long.packet.includes('round 1'), long.packet);
  const short = await task(900);
  assert.deepEqual([times(short.history, 'print("client line 7")'), times(short.packet, 'print("client line 7")')], [0, 1], 'what the history had no room for is in the packet');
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
    for (const [k, name, , dir] of cases) { await put(`cases/${k}/ready/${k}.json`, plan(`doc-1:c-${k}`, name, `up ${name}`)); await put(`round/${dir}/j/${k}/log.txt`, log(name, `up ${name}`)); }
    for (const dir of ['returns-1', 'returns-1-b2']) await put(`round/${dir}/index.json`, { schema: 'device-returns@1', jobs: [{ job: 'j', plan_run: null, rows: cases.filter((one) => one[3] === dir).map(([k, , verdict]) => ({ item: `9000${k}`, verdict, log: `j/${k}/log.txt`, sessions: {}, syntax_rejected: [], execution_refused: [] })) }] });
    await put('round/plan-run/run.json', { items: cases.map(([k]) => ({ id: `doc-1:c-${k}`, fields: { autoid: `9000${k}` } })) });
    const make = () => makeFailurePacket({ cwd, returnsHint: 'round/returns-1', outPath: 'round/analysis/00.json', caseIds: new Set(['900000', 'doc-1:c-00']), round: 1, pack: 'case-compile@test', knowledge: KNOWLEDGE });
    const made = await make();
    assert.ok(!('skipped' in made), JSON.stringify(made).slice(0, 400));
    assert.deepEqual(made.packet.same_command, [{ kind: 'computed', command: 'show widget', failed: [{ case: '900001', log: 'round/returns-1-b2/j/01/log.txt' }], passed: [{ case: '900003', log: 'round/returns-1/j/03/log.txt' }, { case: '900002', log: 'round/returns-1-b2/j/02/log.txt' }] }]);
    assert.match(made.rendered, /- show widget\n {4}a failed check reads it in 1: 900001 \(round\/returns-1-b2\/j\/01\/log\.txt\)\n {4}checked by 2 that passed: 900003/);
    assert.deepEqual(made.packet.commands.map((one) => one.path), ['/commands/widget/on', '/commands/show/widget'], 'a plan of steps gets the entries of its commands as a plan of blocks does');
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
    await put('cases/00/ready/00.json', planOf({ steps: lines.map((line, at) => call('dut0', 'exec', [line], {}, `读${'零一二三四五六'[at]}`)), expects: [{ text: 'w1  up', after: 5, quote: QUOTE }] }));
    await put('round/returns-1/j/00/log.txt', log);
    await put('round/returns-1/index.json', { schema: 'device-returns@1', jobs: [{ job: 'j', plan_run: 'run_x', rows: [{ item: ITEM, verdict: 'fail', log: 'j/00/log.txt', sessions: { 'dut0.txt': 'j/00/dut0.txt' }, syntax_rejected: [{ command: 'show widget 9 9', session: 'dut0.txt' }], execution_refused: [] }] }] });
    await put('round/plan-run/run.json', { items: [], command_policy: { schema: 'command-policy@1', inverse_rules: [], read_only: ['/commands/show'] } });
    const made = async (text: string) => { await put('round/returns-1/j/00/dut0.txt', text); const one = await makeFailurePacket({ cwd, returnsHint: 'round/returns-1', outPath: 'round/analysis/00.json', caseIds: new Set([ITEM]), round: 1, pack: 'case-compile@test', knowledge: KNOWLEDGE }); assert.ok(!('skipped' in one), JSON.stringify(one).slice(0, 300)); return one; };
    const whole = await made(session());
    assert.deepEqual(whole.packet.divided_replies, [{ kind: 'computed', call: 'dut0.exec', command: 'show widget', calls: [{ number: '[2]', at: 0, command: 'show widget' }, { number: '[3]', command: 'show widget 100' }, { number: '[5]', at: 4, command: 'show widget "w1"' }], checks: [{ ids: ['F1'], in: ['[3]'] }] }]);
    assert.match(whole.rendered, /- F1: replies to dut0\.exec\n {5}0 s  \[2\]  has it not  show widget\n {10}\[3\]  has it      show widget 100\n {5}4 s  \[5\]  has it not  show widget "w1"\n/);
    // The plan run of a compile before the policy, and a session that came back without its beginning.
    assert.match((await made(session(2))).rendered, /\[2\]  not known   show widget\n {10}\[3\]  has it      show widget 100\n/);
    await put('round/plan-run/run.json', { items: [] });
    assert.equal((await made(session())).packet.divided_replies, undefined, 'what only reads is not known');
    // What may stand between two reads of one state: a wait, a shell command of a host, the choice of a cell. A call that brings a file to the device has no command to be read.
    await put('round/plan-run/run.json', { items: [], command_policy: { schema: 'command-policy@1', inverse_rules: [], read_only: ['/commands/show'] } });
    await put('round/plan-run/sources/profile.json', { allowed: [{ object: 'dut0', method: 'exec', parameters: { line: 'device_cli' } }, { object: 'dut0', method: 'pick', parameters: { output: 'cell_source', row: 'cell_selection' } }, { object: 'dut0', method: 'bring', parameters: { file: 'ssl_material' } }, { object: 'clock', method: 'wait', parameters: { seconds: 'wait' } }, { object: 'host1', method: 'shell', parameters: { line: 'host_shell' } }] });
    const between = async (...steps: Array<ReturnType<typeof call>>): Promise<string[] | undefined> => {
      await put('cases/00/ready/00.json', planOf({ steps: [call('dut0', 'exec', ['show widget "w1"'], {}, '读四'), ...steps, call('dut0', 'exec', ['show widget 100'], {}, '再读')], expects: [{ text: 'w1  up', after: 1, quote: QUOTE }] }));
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
