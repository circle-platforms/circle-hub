import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from '../testing/blocks.ts';
import { CALLS, writerTask } from '../testing/writer-task.ts';
import { buildCompileBrief, seenBy, type BriefKnowledge, type CompileBriefV1 } from './authoring-brief.ts';
import { draftProblems } from './draft-shape.ts';
import { withDefaults } from './plan-defaults.ts';
import type { RunChecks } from './plan-ir.ts';
import type { PriorRoundRecord } from './rework-history.ts';
import { exampleDraft, lookUpLines, PLAN_FIELDS, statedSignature, writerTools } from './writer-task.ts';
import { hostReadNote } from './device-read-lines.ts';
import { readonlyLinuxRefusal } from './readonly-linux.ts';
import { lookupField } from './contract-lookup.ts';

const ROOT = 'a'.repeat(64), hash = (sign: string): string => sign.repeat(64);
const entry = (path: string, sign: string, statement: string, kind = 'definition') => ({ kind, statement, reference: `tree:${ROOT}${path}@${hash(sign)}` });
const node = (path: string, children: string[], entries: ReturnType<typeof entry>[] = []) => [path, { path, children: children.map((name) => ({ name, path: `${path}/${name}` })), entries }] as const;
const knowledge = { root: ROOT, lines: new Map(), parameters: new Map(), nodes: new Map([
  node('/commands', ['widget', 'show']), node('/commands/widget', ['on']), node('/commands/show', ['widget']),
  node('/commands/widget/on', [], [entry('/commands/widget/on', '1', 'widget on <arg1:string>\n  Turn it on\n  级别：CLI_LEVEL_CONFIG'), entry('/commands/widget/on', '2', 'widget on <widget_name>', 'usage')]),
  node('/commands/show/widget', [], [entry('/commands/show/widget', '3', 'show widget [<arg1:string="">]\n  Show it\n  级别：CLI_LEVEL_ENABLE')]),
  node('/manual/widgets', [], [entry('/manual/widgets', '4', '部件创建后默认停用。', 'text')]),
]) } as unknown as BriefKnowledge;
const MANUAL = `tree:${ROOT}/manual/widgets@${hash('4')}`;
const item = (preconditions: unknown[], issues: unknown[] = []) => ({ id: 'doc:01', fields: { autoid: '990000000000000401', title: '查看状态', path: ['文档', '部件', '查看状态'], expected_nodes: [], recomposition: { receipt: `rec:${hash('b')}`, record: {
  schema: 'recompose-record@2', test_case_identifier: { id: '990000000000000401', title: '查看状态' }, traceability: { source_atoms: [{ id: 'a1', kind: 'action', text: '查看部件' }, { id: 'a2', kind: 'expectation', text: '状态为启用' }] },
  expected_results: { slots: [] }, preconditions, open_issues: [{ missing: '部件的名称没有写', next_action: '取一个名称', audience: '编写模型', due: '编写之前' }, ...issues],
  test_inputs: { actions: [{ atom_id: 'a1', adaptation: { parts: [{ action: 'structural_completion', adapted_text: '查看部件的状态', commands: ['show widget w1'], command_refs: [], equivalence_reason: '', equivalence_refs: [`tree:${ROOT}/commands/show/widget@${hash('3')}`], load_bearing: false, conditions: [] }] } }] } } } } });
const pre = (more: Record<string, unknown>) => ({ id: 'p1', atom_id: 'a1', status: 'missing', adjudication_state: 'missing_prerequisite', summary: '先创建并启用部件', source_refs: [MANUAL], ...more });
const briefOf = (preconditions: unknown[] = [pre({})], issues: unknown[] = []): CompileBriefV1 => buildCompileBrief({ item: item(preconditions, issues), index: '01', knowledge, policy: null })!;
const sections = (text: string): string[] => [...text.matchAll(/^## (.*)$/gm)].map((hit) => hit[1]!);

test('the task begins with the author\'s words and one sentence on what the plan is for, and gives each fact once', () => {
  const text = writerTask({ brief: briefOf(), knowledge, rulings: ['只看一个部件'], references: ['What the device dev0 printed is in device-reads: a.txt'] });
  assert.ok(text.startsWith(['# The plan of test case 990000000000000401', '', '## What this case has to show', 'Path: 文档 > 部件 > 查看状态', '- a1, step: 查看部件', '- a2, expected result: 状态为启用',
    'The plan does these steps on the test environment.', '- Decided by the user: 只看一个部件', '', 'Write the plan to cases/01/plan/01.json (item doc:01).'].join('\n')), text);
  assert.deepEqual(sections(text), ['What this case has to show', 'Runs of this case before this compile', 'What the recomposition of the case found', 'The test environment', 'The calls of a step (object: methods)', 'Commands', 'What a plan looks like', 'Look-ups and the check', 'What the user asked for, word for word']);
  for (const once of ['先创建并启用部件', '部件创建后默认停用。', '部件的名称没有写', 'show widget w1', 'node check-plan.ts --file 01.json']) assert.equal(text.split(once).length, 2, once);
  // A locator takes a reference whose hashes are cut to twelve characters.
  assert.ok(text.includes(`- tree:${'a'.repeat(12)}/manual/widgets@${'4'.repeat(12)}\n  部件创建后默认停用。`) && !/[0-9a-f]{64}/.test(text));
  assert.ok(text.includes('- 部件的名称没有写 | next: 取一个名称') && !text.includes('编写模型') && !text.includes('编写之前'), 'whose turn it is says nothing to the writer');
});

// The words of an output that no source has cost eight writers and analysts of 3.42.1 88,000 characters of thinking, and no task said that the replies of earlier runs were not fetched.
test('where the replies of earlier runs could not be fetched the task says so, without the words of the Hub on it, and nothing where the Hub knows no such run', () => {
  const told = (history: Partial<CompileBriefV1['prior_device_history']>): string => { const brief = structuredClone(briefOf()); brief.prior_device_history = { ...brief.prior_device_history, ...history }; return writerTask({ brief, knowledge }); };
  const text = told({ status: 'unavailable_from_hub', unavailable_reason: '合成：Hub 没有答复' });
  assert.ok(text.includes('## Runs of this case before this compile\nIt is not known whether there are any: no reply of a device to this case from before this compile is here.\n') && !text.includes('合成：Hub'), text);
  assert.ok(!told({ status: 'none_found' }).includes('Runs of this case before this compile'));
});

test('how the recomposition says the expected result is seen stands with what it found, and nothing where it says nothing', () => {
  const text = writerTask({ brief: briefOf(), knowledge, seen: '执行 show widget w1，看状态一栏' });
  assert.ok(text.includes('nobody has confirmed them.\nHow the expected result is seen, by its reading: 执行 show widget w1，看状态一栏\nHow the words of the author are carried over:'), text);
  assert.ok(!writerTask({ brief: briefOf(), knowledge }).includes('How the expected result is seen'));
  const record = (method: unknown) => ({ expected_results: { method } });
  assert.deepEqual([seenBy(record({ kind: 'declared', text: ' 看状态 ' })), seenBy(record({ kind: 'missing', text: null })), seenBy({}), seenBy(null)], ['看状态', null, null, null]);
});

test('a condition stands under what it is to the writer: to be set up, taken as settled, or not settled, whatever its status says beside', () => {
  const text = writerTask({ brief: briefOf([pre({}), pre({ id: 'p2', adjudication_state: 'settled', summary: '没有写数量，本记录取 5' }), pre({ id: 'p3', adjudication_state: 'underdetermined', summary: '没有写看哪一侧' })]), knowledge });
  const at = ['It judges that the steps need this and that the test case does not say so. The plan sets it up:\n- [a1] 先创建并启用部件', 'What it takes as settled, in its own words:\n- [a1] 没有写数量，本记录取 5', 'Not settled:\n- [a1] 没有写看哪一侧'].map((words) => text.indexOf(words));
  assert.ok(at.every((place, n) => place > (at[n - 1] ?? 0)), `${at} ${text}`);
});

test('the words of a source that a condition quotes stand apart from those of the recomposer, with the place they are from', () => {
  const SPEC = `src:${hash('5')}`, settled = (more: Record<string, unknown>) => pre({ status: 'declared', adjudication_state: 'settled', source_refs: [SPEC], ...more });
  const text = writerTask({ brief: briefOf([settled({ quote: '列一：剩余的数量', summary: '取 5 以后这一列是 5' }), settled({ quote: '该命令只能查看。', summary: '“该命令只能查看。”' }), settled({ summary: '按默认值' }), pre({ quote: '部件创建后默认停用。' })]), knowledge });
  assert.ok(text.includes(`From the sources, word for word:\n- [a1] “列一：剩余的数量” (src:${'5'.repeat(12)})\n  Its reading: 取 5 以后这一列是 5\n- [a1] “该命令只能查看。” (src:${'5'.repeat(12)})\nWhat it takes as settled, in its own words:\n- [a1] 按默认值\n`), text);
  assert.ok(text.includes(`The plan sets it up:\n- [a1] 先创建并启用部件\n  “部件创建后默认停用。” (tree:${'a'.repeat(12)}/manual/widgets@${'4'.repeat(12)})\n`), text);
});

test('the lines that the author wrote for a branch stand among what the recomposition found, his words first and under them whose each sentence is; a record that says nothing of them adds nothing', () => {
  const rows = [{ line: '部件都要启用', summary: '默认停用，要执行 widget on', quote: '部件创建后默认停用。', source_refs: [MANUAL] }], told = { brief: briefOf(), knowledge, branchNotes: ['- Written by the author for every case below "部件": "部件都要启用\\n只看一个部件" (src:5)'] };
  const text = writerTask({ ...told, branch: [{ line: '部件都要启用', rows }, { line: '只看一个部件', rows: [{ line: '只看一个部件', summary: 'a1 看全部部件', replaced_by: 'a1' }] }] }), block = ['What the author wrote once for every case of the branch, line by line:',
    '- “部件都要启用”', '  Its reading: 默认停用，要执行 widget on', `  From a source, word for word: “部件创建后默认停用。” (tree:${'a'.repeat(12)}/manual/widgets@${'4'.repeat(12)})`,
    '- “只看一个部件”', '  Its reading: a1 看全部部件', '  It judges that a1 says otherwise', ''].join('\n');
  assert.ok(text.includes(`Commands: \`show widget w1\`\n${block}It judges that the steps need this`), text);
  assert.equal(text.replace(block, ''), writerTask(told), 'and nothing else of the task changes');
  assert.ok(text.indexOf('- Written by the author for every case below') < text.indexOf('## What the recomposition of the case found'), 'the note stays with the author\'s words');
  // The whole entry behind such a sentence stands with those that the other rows cite, where a locator finds it.
  const whole = `- tree:${'a'.repeat(12)}/manual/widgets@${'4'.repeat(12)}\n  部件创建后默认停用。`, bare = { brief: briefOf([]), knowledge };
  assert.deepEqual([writerTask(bare).includes(whole), writerTask({ ...bare, branch: [{ line: '部件都要启用', rows }] }).includes(`before the words:\n${whole}`)], [false, true]);
});

test('an open point that quotes a specification cites it by the cut reference, as the task does elsewhere', () => {
  const text = writerTask({ brief: briefOf([pre({})], [{ atom: 'a2', missing: '规格书另有说法', quote: '状态只有停用', source_ref: `src:${hash('5')}` }]), knowledge });
  assert.ok(text.includes(`“状态只有停用” (src:${'5'.repeat(12)})`) && !/[0-9a-f]{64}/.test(text), text);
});

test('an address in the author\'s words that the environment does not have is named, with the field that records what takes its place, and one under test stays', () => {
  const task = (text: string): string => writerTask({ atoms: [{ atom_id: 'a1', kind: 'action', text }] });
  assert.ok(task('向 203.0.113.7 和 2001:db8::7 发请求').includes('- 203.0.113.7 and 2001:db8::7 are not addresses of this environment. Where one of this environment takes the place of an address of the author, its binding names that one in author_case_literal. An address that is itself what the case tests stays as it is.'));
  assert.ok(task('回答是 203.0.113.7').includes('- 203.0.113.7 is not an address of this environment. '), 'the program cannot tell a server of the author from a value under test');
  assert.ok(!task('版本 1.2.3，时间 10:20:30').includes('author_case_literal'));
});

// 24 of 41 writers of a compile of 2026-12-26 made an address up and learned from the last check of all that it takes none of these. Their task said that it is not known which addresses are free.
test('the task names the addresses that the run may use for virtual services and floating addresses, for each subnet, or says that it has none, and which addresses the check takes', () => {
  const member = (device: string, type: string, address: string) => ({ device, type, address }), task = (given: Record<string, string[]>, text = '查看部件'): string => {
    const brief = structuredClone(briefOf());
    brief.materials.bed_facts = { ...brief.materials.bed_facts, bed_name: 'bed-a', facts_status: 'extracted_from_frozen_manifest', segments: ([['192.0.2.0/24', 'ipv4', [member('dut0', 'load-balancer', '192.0.2.10'), member('host1', 'server', '192.0.2.90')]], ['2001:db8:0:0:0:0:0:0/64', 'ipv6', [member('dut0', 'load-balancer', '2001:db8::10')]], ['198.51.100.0/24', 'ipv4', [member('host2', 'client', '198.51.100.5')]]] as const)
      .map(([subnet, family, members]) => ({ subnet, family, members: [...members], ...(given[subnet] ? { case_addresses: given[subnet] } : {}) })) };
    return writerTask({ brief, knowledge, atoms: [{ atom_id: 'a1', kind: 'action', text }] });
  };
  const rule = 'A parameter of a command that is an address takes only the addresses above, a network with its mask that one of them lies in, and an address that the author wrote.', given = { '192.0.2.0/24': ['192.0.2.21', '192.0.2.40', '192.0.2.20'], '2001:db8:0:0:0:0:0:0/64': ['2001:db8::ff', '2001:db8::100'] };
  assert.ok(task(given).includes(`- 198.51.100.0/24: host2 198.51.100.5\nAddresses that no machine has and that this run may use for virtual services and floating addresses:\n- 192.0.2.0/24: 192.0.2.20-192.0.2.21, 192.0.2.40\n- 2001:db8:0:0:0:0:0:0/64: 2001:db8::ff-2001:db8::100\n${rule}\n`), task(given));
  assert.ok(task({}).includes(`- 198.51.100.0/24: host2 198.51.100.5\nThis run has no address of its own for virtual services and floating addresses.\n${rule}\n`), task({}));
  // One that the author wrote is no stranger to the environment where the run may use it.
  assert.deepEqual([given, {}].map((one) => task(one, '向 192.0.2.40 发请求').includes('- 192.0.2.40 is not an address of this environment.')), [false, true]);
});

test('a command is told by its two signatures on one line, under its level and the method that sends it', () => {
  const text = writerTask({ brief: briefOf(), knowledge, lines: ['widget on w1', 'no such command'] });
  // A command that only an example of the manual names is one the case needs as well: its level and its parameters stand here too.
  const cited = structuredClone(knowledge) as BriefKnowledge, spot = cited.nodes.get('/manual/widgets')!;
  (spot.entries[0] as { statement: string }).statement = '配置示例：\nDemo(config)#widget on w1\n说明：widget 名称自定';
  assert.match(writerTask({ brief: buildCompileBrief({ item: item([pre({})]), index: '01', knowledge: cited, policy: null })!, knowledge: cited }), /sent with cmd_config:\n- widget on <arg1:string>/);
  assert.ok(!writerTask({ brief: briefOf(), knowledge }).includes('- widget on'));
  assert.match(text, /^CLI_LEVEL_ENABLE, sent with cmd_enable:\n- show widget \[<arg1:string="">\]\nCLI_LEVEL_CONFIG, sent with cmd_config:\n- widget on <arg1:string>   manual: widget on <widget_name>$/m);
});

test('a signature has the numbers the tree states for a parameter, and those of its type where the description leaves a doubt', () => {
  const told = (text: string): string => statedSignature(`widget size [<arg1:int 0..4294967295="65535">]\n  Set it\n  arg1: ${text}`);
  assert.equal(told('Size for WIDGET/2. The value range is 16384 to 131,072, in octets. The default value is 65535.'), 'widget size [<arg1:int 16384..131072="65535">]');
  for (const doubt of ['Size.', 'The range is 536~1460 or 0', 'Group (0 to 1023, or 1024 for all groups)', 'Rate (10-102400) or, by requests, (1-20000000)', 'From 5 to 5000000000'])
    assert.equal(told(doubt), 'widget size [<arg1:int 0..4294967295="65535">]', doubt);
});

test('the calls of a step stand by what they send; those of a partition only for a case in one, and never the check of the executor or what the program writes', () => {
  const text = writerTask({ brief: briefOf(), knowledge });
  assert.ok(text.includes('- a line on the command line of a device: SEAT_0: cmd_enable, cmd_config\n- a line in the shell of a test host: host1 and host2: cmd\n- a wait of so many seconds: time: sleep'), text);
  assert.ok(!/cmd_seg_config|table_cell|check_point/.test(text));
  const inside = structuredClone(briefOf());
  inside.materials.original_case.execution = { path: [], claims: [{ segment: { named: false }, quote: '分区内' }], scope: null, calls: [] };
  const partition = writerTask({ brief: inside, knowledge });
  // The check takes two methods of the whole device in such a case, for a line that only reads, and sends the plan back for any other line: the list named these methods with those of the partition.
  assert.ok(partition.includes('The author works inside a partition.') && partition.includes('- a line on the command line of a device: SEAT_0: cmd_seg_config\n- a line that only reads or that runs in the global session only, outside the partition: SEAT_0: cmd_enable, cmd_config\n- a line in the shell'), partition);
  assert.ok(!text.includes('outside the partition') && !writerTask({ brief: inside, knowledge, calls: CALLS.filter((call) => !call.method.startsWith('cmd_seg_')) }).includes('outside the partition'));
  assert.match(partition, /CLI_LEVEL_ENABLE, sent with cmd_seg_config:/, 'the only method there is inside');
  // A command that the recomposition cites and the product runs in the global session alone stands there too, with the method that the check takes for it. It was missing without a word.
  const cites = structuredClone(inside); cites.materials.commands_and_manual.global_only_paths = ['/commands/widget/on'];
  const isGlobal = (path: string): boolean => path === '/commands/widget/on';
  assert.match(writerTask({ brief: cites, knowledge, globalOnly: isGlobal }), /^CLI_LEVEL_CONFIG, sent with cmd_config outside the partition, in the global session only:\n- widget on /m);
  assert.match(writerTask({ brief: cites, knowledge, globalOnly: isGlobal, calls: CALLS.filter((call) => call.method.startsWith('cmd_seg_')) }), /^CLI_LEVEL_CONFIG, in the global session only:\n- widget on /m);
});

// The program refuses a step by the scope of the actions that it carries out. A task that lists the methods of the global session alone sends the writer into that refusal.
test('the task of a case whose actions run in different scopes names the methods of each, with the actions that they are for', () => {
  const brief = structuredClone(briefOf()), claim = { identity: { from_plan: true }, depth: 0, quote: '分区内' };
  const of = (...segments: Array<null | { named: false }>): string => { brief.materials.original_case.execution = { path: [], claims: segments.map((segment, i) => ({ atom_id: `a${i + 1}`, segment, ...claim })), scope: null, calls: [] }; return writerTask({ brief, knowledge, lines: ['widget on w1'], globalOnly: (path) => path === '/commands/widget/on', atoms: segments.map((_, i) => ({ atom_id: `a${i + 1}`, kind: 'action', text: '查看部件' })) }); };
  const text = of(null, { named: false }, { named: false });
  assert.ok(text.includes('- The author works in the global session in a1, and inside a partition in a2 and a3. The executor makes the partition on one device, before the first line that cmd_seg_config or cmd_seg_enable sends there, and removes it at the end.\n- Where lines sent to a device name an action in author_step_refs, one of them is sent in the session of that action. For an action inside the partition a line that only reads, or that runs in the global session only, is taken as well.'), text);
  assert.ok(!text.includes('a client alone'), 'who carries an action out is not known here');
  assert.ok(text.includes('- a line on the command line of a device, in the global session, for a1, and for every action a line that only reads or that runs in the global session only: SEAT_0: cmd_enable, cmd_config\n- a line on the command line of a device, inside the partition, for a2 and a3: SEAT_0: cmd_seg_config\n- a line in the shell of a test host: '), text);
  assert.match(text, /^CLI_LEVEL_ENABLE, sent with cmd_enable, and inside the partition with cmd_seg_config:$/m); 
  // A command that the product runs in the global session alone stood under a heading that offered the method of the partition for it, which the check then refused.
  assert.match(text, /^CLI_LEVEL_CONFIG, sent with cmd_config, in the global session only:\n- widget on /m);
  const both = structuredClone(brief); both.materials.original_case.execution = { path: [], claims: [{ atom_id: 'a1', segment: null, ...claim }, { atom_id: 'a1', segment: { named: false }, ...claim }], scope: null, calls: [] };
  assert.ok(writerTask({ brief: both, knowledge }).includes('- The author works in the global session in a1, and inside a partition in a1: a1 has a part in each. The executor makes'));
  const methods = (task: string): string[] => [...task.matchAll(/"method": ?"(cmd_\w+)"/g)].map((hit) => hit[1]!);
  assert.deepEqual([methods(text)[1], methods(of({ named: false }, null))[1]], ['cmd_config', 'cmd_seg_config'], 'the step of the first action in the example');
  // All in one partition is the case of one scope, and without methods of a partition there is none to name.
  assert.ok(of({ named: false }, { named: false }).includes('- The author works inside a partition. The executor makes it on one device'));
  assert.ok(!writerTask({ brief: (of(null, { named: false }), brief), knowledge, calls: CALLS.filter((call) => !call.method.startsWith('cmd_seg_')) }).includes('partition'));
});

test('the commands that are never sent stand with the calls of a step, and none of them among the commands that a method sends', () => {
  const destructive = { source: 'fixture', sha256: hash('e'), exact: ['/commands/widget/reset'], prefixes: ['/commands/clear/all'], segments: ['on'] }, task = (more = {}): string => writerTask({ brief: briefOf(), knowledge, lines: ['widget on w1'], ...more }), text = task({ destructive });
  assert.ok(text.includes('SEAT_0: cmd_enable, cmd_config\n- never sent to a device: `widget reset`; `clear all` and the commands under it; every command with the word on in its name\n- a line in the shell of a test host: '), text);
  assert.deepEqual([text.includes('\n- show widget '), text.includes('\n- widget on ')], [true, false]);
  assert.deepEqual([task().includes('never sent'), task().includes('\n- widget on ')], [false, true]);
  assert.ok(!task({ destructive, calls: CALLS.filter((call) => call.object !== 'SEAT_0') }).includes('never sent'), 'without a call that sends such a line');
});

test('what a check can ask stands with the calls, and by itself what only blocks can', () => {
  const said = (checks: RunChecks): string => /^- a check, .*$/m.exec(writerTask({ brief: briefOf(), knowledge, checks }))![0];
  const absent = 'with op not_found, that a piece of the expected result does not, or a parameter that the plan configured and removed before on the object that is read', any = 'with op not_found, that any text does not';
  assert.equal(said({ steps: ['not_found', 'found_times'], blocks: ['found', 'not_found', 'abs_found', 'found_times'], relations: [] }), `- a check, of the output of one step, and every one has to hold: that a text stands in it; ${absent}; with op found_times, that the text stands there exactly \`count\` times. In blocks also: ${any}`);
  assert.equal(said({ steps: ['number_before', 'number_after'], blocks: ['found', 'number_before', 'number_after'], relations: [] }), '- a check, of the output of one step, and every one has to hold: that a text stands in it; with op number_before or number_after, that the number directly before or after the text, read whole, lies from `min` to `max`');
  assert.equal(said({ steps: ['not_found'], blocks: ['found', 'not_found', 'found_times'], relations: ['same', 'differs'] }), `- a check, of the output of one step, and every one has to hold: that a text stands in it; ${absent}. In blocks also: ${any}; with op found_times, that the text stands there exactly \`count\` times; whether two kept outputs are the same or different`);
  const cell = (cells: boolean): boolean => writerTask({ brief: briefOf(), knowledge, checks: { steps: ['not_found'], blocks: ['found'], relations: [], cells } }).includes('\n- a value of an output, in blocks: CAPTURE keeps the output of a command, SELECT_CELL takes one cell without a blank in it out of that, and a later command can have it');
  assert.deepEqual([cell(true), cell(false)], [true, false]);
});

test('where the executor has no call for scripts the task says so, for the role and the list of fields speak of a step that runs one by its name', () => {
  const line = '- a Python script: no call of this executor runs one by its name, so `scripts` has no use here. `file` on a step puts a program on a test host, and a line in its shell runs it';
  assert.ok(writerTask({ brief: briefOf(), knowledge }).includes(`- a wait of so many seconds: time: sleep\n${line}\n`));
  const scripts = writerTask({ brief: briefOf(), knowledge, calls: [...CALLS, { object: 'hosts', method: 'run_python', parameters: { host: 'script_host', script: 'script_name', args: 'script_argument' } }] });
  assert.ok(scripts.includes('- a Python script on a test host: hosts: run_python') && !scripts.includes(line), scripts);
});

test('the look-ups are offered with what they give: the references of a locator, and the names of the fields, each of which a draft has', () => {
  const text = writerTask({ brief: briefOf(), knowledge });
  assert.ok(text.includes("gives its parameters, the manual's text with the references that a locator takes, and its undo") && text.includes('or `--field <name>`, such as steps, expects, blocks, block_context, scripts, address_bindings and cleanup_mode, or a field inside one of them.'), text);
  for (const name of PLAN_FIELDS) assert.match(lookupField(name), new RegExp(`^# Field ${name} of a draft`), name);
});

test('a first plan is shown the form of a draft, which is one: the schema knows its fields and the program can fill in the rest', () => {
  const atoms = [{ atom_id: 'a1', kind: 'action' }, { atom_id: 'a2', kind: 'expectation' }, { atom_id: 'a3', kind: 'expectation' }];
  const draft = JSON.parse(exampleDraft({ item: 'doc:01', calls: CALLS, atoms })) as Record<string, unknown>;
  assert.deepEqual(draftProblems(draft), []);
  assert.deepEqual([(draft.steps as Array<{ method: string }>).map((step) => step.method), (draft.expects as Array<{ locator: unknown }>)[0]!.locator], [['cmd_config', 'cmd_config', 'cmd'], { atom_id: 'a2' }]);
  assert.deepEqual(withDefaults(draft, { fields: { expected_nodes: [{ reference: 'r2', text: '一' }, { reference: 'r3', text: '二' }], source_atoms: [{ id: 'a2', reference: 'r2' }, { id: 'a3', reference: 'r3' }] } }, null).problems.map((one) => one.code), ['expectation_unchecked'], 'what is left is the check of the other result');
  assert.ok(!writerTask({ brief: briefOf(), knowledge, held: { form: 'draft', beside: [] } }).includes('What a plan looks like'), 'a writer that has a plan has the form');
  // With an inventory the bindings name a device and a host that reach each other; in a partition the command goes to the partition.
  const member = (device: string, type: string, address: string) => ({ device, type, address });
  const segments = [{ subnet: '192.0.2.0/24', family: 'ipv4' as const, members: [member('dut0', 'load-balancer', '192.0.2.70'), member('host9', 'client', '192.0.2.9')] }, { subnet: '198.51.100.0/24', family: 'ipv4' as const, members: [member('dut0', 'load-balancer', '198.51.100.70'), member('host2', 'server', '198.51.100.2')] }];
  const near = JSON.parse(exampleDraft({ item: 'doc:01', calls: CALLS, atoms, segments, inside: true })) as Record<string, any>;
  assert.deepEqual(near.address_bindings, { device: { role: 'dut_interface', family: 'ipv4', device: 'dut0', subnet: '198.51.100.0/24' }, host: { role: 'client_host', family: 'ipv4', device: 'host2', same_subnet_as: 'device' } });
  assert.deepEqual([draftProblems(near), near.steps.map((step: Record<string, unknown>) => `${step.object}.${step.method}`)], [[], ['SEAT_0.cmd_seg_config', 'SEAT_0.cmd_seg_config', 'host2.cmd']]);
});

test('a marker of a failure is told with its exception: the line a check looks for', () => {
  const brief = structuredClone(briefOf());
  brief.materials.bed_facts = { ...brief.materials.bed_facts, facts_status: 'extracted_from_frozen_manifest', execution_failure_markers: ['Not carried out'] };
  assert.ok(writerTask({ brief, knowledge }).includes('A line of output with one of these texts fails the case, unless a check of the plan looks for it: "Not carried out"'));
});

test('a rework says what its file holds and what the last run showed, and when a plan runs again as it is', () => {
  const round = (n: number, label: string) => ({ round: n, planSource: `r${n}/01.json`, plan: null, deviceEvidence: { round: n, verdict: 'fail', syntaxRejected: [], executionRefused: [], stepExcerpts: [], anomalyLines: [], sessionFiles: {}, logFile: null }, gateRefusals: [], errorSignatures: [], attribution: { round: n, sourceFile: `n${n}`, confidence: 'hypothesis', judged: '未通过', remedy: '', label, evidenceQuotes: [] } }) as unknown as PriorRoundRecord;
  const text = (label: string, held: { form: 'draft' | 'sent'; beside: string[]; was?: 'settled' }) => writerTask({ round: 3, rounds: [round(1, 'unattributed'), round(2, label)], held });
  const own = text('unattributed', { form: 'draft', beside: ['a.py'] });
  assert.match(own, /^# The plan of test case 990000000000000401, round 3\n/, 'how many rounds are left is no reason for a check');
  assert.ok(own.includes('It holds the plan of round 2, as its writer left it, for you to change. The file it names, a.py, stands beside it.'));
  assert.ok(own.includes('A plan that is left unchanged is not run again.'));
  assert.deepEqual(sections(own).slice(0, 3), ['What this case has to show', 'The last run (round 2): fail', 'Earlier rounds of this case']);
  const device = text('target_side', { form: 'sent', beside: [] });
  assert.ok(device.includes('It puts the cause on the device: the plan is run again as it is when you leave it unchanged.') && device.includes('in the form it was sent in (slots.plan)') && device.includes('and `unsettled` stands at its top, beside item.'));
  // Its runs were counted, or it lacks a setting: the analysis lays it on the device, and the plan does not run again as it is.
  const counted = text('target_side', { form: 'draft', beside: [], was: 'settled' });
  assert.ok(counted.includes('It holds the plan of round 2, as its writer left it') && counted.includes('A plan that is left unchanged is not run again.') && !counted.includes('is run again as it is'), counted);
});

test('what was found in a plan that fails now and then is told whole to its next writer, also where its last run passed, and once', () => {
  const cause = `步骤 1 的设置下发得太晚。${'合成说明，'.repeat(60)}到此为止`;
  const round = (sourceFile: string) => ({ round: 1, planSource: 'r1/01.json', plan: null, deviceEvidence: { round: 1, verdict: 'fail', syntaxRejected: [], executionRefused: [], stepExcerpts: [], anomalyLines: [], sessionFiles: {}, logFile: null }, gateRefusals: [], errorSignatures: [], attribution: { round: 1, sourceFile, confidence: 'hypothesis', judged: '步骤 1 有错', remedy: '', cause, label: 'producer_error', evidenceQuotes: [] } }) as unknown as PriorRoundRecord;
  const text = (sourceFile: string) => writerTask({ round: 2, rounds: [round(sourceFile)], held: { form: 'draft', beside: [], was: 'passed' }, passed: ['## The last run: pass', '- log r2/log.txt, plan r2/01.json'] });
  const fault = text('cases/01/plan-fault/01.json');
  assert.ok(fault.includes('What was said of this plan. Nobody has confirmed it:\n- 步骤 1 有错\n- Cause: 步骤 1 的设置下发得太晚。') && fault.includes('到此为止'), fault);
  assert.equal(fault.split('步骤 1 的设置下发得太晚').length - 1, 1, 'it does not stand with the earlier rounds too');
  assert.ok(!text('rework-2/notes/01.json').includes('What was said of this plan'), 'an analysis of a run before the pass stands with the earlier rounds alone');
});

test('a plan that passed in the last run is said to have passed: the failures stand as earlier rounds, and a plan no device has run is not called that of a round', () => {
  const failed = (n: number) => ({ round: n, planSource: `r${n}/01.json`, plan: null, deviceEvidence: { round: n, verdict: 'fail', syntaxRejected: [], executionRefused: [], stepExcerpts: [], anomalyLines: [], sessionFiles: {}, logFile: null }, gateRefusals: [], errorSignatures: [], attribution: { round: n, sourceFile: `n${n}`, confidence: 'hypothesis', judged: '未通过', remedy: '换一个写法', label: 'producer_error', evidenceQuotes: [] } }) as unknown as PriorRoundRecord;
  const text = (was: 'passed' | 'ran' | 'silent' | 'new', passed?: string[]) => writerTask({ round: 3, rounds: [failed(1), failed(2)], held: { form: 'draft', beside: [], was }, note: '审核退回：合成', ...(passed ? { passed } : {}) });
  const back = text('passed', ['## The last run: pass', '- log deliver-1/log.txt, plan deliver-1/01.json']);
  assert.ok(back.includes('It holds the plan that passed in the last run, as its writer left it, for you to change.'), back);
  assert.deepEqual(sections(back).slice(0, 4), ['What this case has to show', 'Why it comes to you', 'The last run: pass', 'Earlier rounds of this case']);
  assert.ok(back.includes('- Round 1: fail') && back.includes('- Round 2: fail') && !/换一个写法|not run again|The last run \(round/.test(back), back);
  // Rewritten once and sent back again: the run that passed was that of the plan before.
  assert.ok(text('new', ['## The last run: pass']).includes('It holds a plan that no device has run yet, as its writer left it'));
  const other = text('new');
  assert.ok(other.includes('## The last run (round 2): fail') && !other.includes('A plan that is left unchanged is not run again.'), 'what becomes of the plan that ran says nothing of the one in the file');
  assert.ok(text('ran').includes('It holds the plan of round 2, as its writer left it'));
  // The plan in the file has run since, and that run says nothing of it. The one before is of another plan.
  const silent = text('silent');
  assert.ok(silent.includes('It holds a plan whose last run came to no conclusion, as its writer left it') && silent.includes('## The last run that came to a conclusion (round 2): fail') && !silent.includes('is not run again'), silent);
});

// The second writer after such an audit read "The last run: pass ... Every check of the plan held", and nothing of what the audit had found: the plan that was written in between had not run.
test('where the last run passed and an audit then sent its plan back, the section on that run says what was found as soon as the file holds another plan', () => {
  const pass = (after: number, n: number) => ({ after, plan: `r${n}/01.json`, log: `r${n}/returns-1/j/log.txt` }), refused = (n: number) => ({ in: `r${n}/returns-1`, why: 'a missing row passes too' });
  const last = (was: 'passed' | 'new', refusedPass: { in: string; why: string }) => { const text = writerTask({ held: { form: 'draft', beside: [], was }, passed: ['## The last run: pass', '- log r2/returns-1/j/log.txt, plan r2/01.json'], passes: [pass(0, 1), pass(0, 2)], refusedPass }), from = text.indexOf('## The last run'); return text.slice(from, text.indexOf('\n\n', from)); };
  assert.equal(last('new', refused(2)), '## The last run: pass\nAn audit sent the plan r2/01.json back: a missing row passes too\n- log r2/returns-1/j/log.txt, plan r2/01.json');
  assert.equal(last('passed', refused(2)), '## The last run: pass\n- log r2/returns-1/j/log.txt, plan r2/01.json', 'of the plan that is in the file it stands above, as the reason why the case comes to this writer');
  for (const was of ['passed', 'new'] as const) assert.match(last(was, refused(1)), /^## The last run: pass\nAn audit sent the plan r1\/01\.json back: a missing row passes too\n/, 'nor is it lost of a run before');
});

test('what a specification says of the commands the recomposition names stands in the task with its file and lines, and of other commands nothing', () => {
  const text = ['# 命令', '**show widget** *\\[widget\\_name\\]*', '', '该命令用于显示部件。', '-----', '列名称含义：', 'ST：状态。', '', '**widget on**', '', '启用。'].join('\n');
  const file = { reference: `src:${hash('c')}`, document: 'spec.md', path: 'recompose-run/sources/evidence', bytes: 200, text }, task = writerTask({ brief: briefOf(), knowledge, specifications: [{ ...file, quotable: true }] });
  // The words show the form in which a plan quotes them, by the lines that stand beside them.
  assert.ok(task.includes(`\n- Specification: recompose-run/sources/evidence (spec.md, 200 B). A locator quotes its lines: {"reference": "src:${'c'.repeat(12)}", "line_range": [<first>, <last>]}\n`), task);
  assert.ok(task.includes(['## What the specifications say of the commands of this case',
    'On `show widget`, recompose-run/sources/evidence lines 2-7:', '  **show widget** *\\[widget\\_name\\]*', '  该命令用于显示部件。', '  列名称含义：', '  ST：状态。', '', '## What the recomposition of the case found'].join('\n')), task);
  // The plans of a run that is not bound to it cannot quote it. The recomposition cites it by its reference all the same.
  const bare = writerTask({ brief: briefOf(), knowledge, specifications: [file] });
  assert.ok(bare.includes(`\n- Specification: recompose-run/sources/evidence (spec.md, 200 B), cited as src:${'c'.repeat(12)}. A plan of this run cannot quote it\n`), bare);
  // Beside its manual a run without a specification says that it has none, and nothing else of the task is another.
  const none = writerTask({ brief: briefOf(), knowledge }), told = '## The specification and the manual\n- Specification: none is bound to this compile.\n- Manual of this build: the folder run/knowledge/manual. ';
  const withManual = writerTask({ brief: briefOf(), knowledge, manual: 'run/knowledge/manual' }), at = withManual.indexOf(told);
  assert.ok(at > 0 && !none.includes('Specification'), withManual);
  assert.equal(withManual.slice(0, at) + withManual.slice(withManual.indexOf('\n\n', at) + 2), none);
});

test('the texts of a real contract stand in the task: the fixture of the blocks renders without a brief too', () => {
  const allowed = fixture().profile.allowed;
  assert.match(writerTask({ calls: allowed }), /## The calls of a step/);
});

test('a writer that may read a test host is told which programs such a line can run, and the gate takes each of them', () => {
  const told = lookUpLines({ tools: { check: 'check', command: 'lookup', contract: 'contract', host: 'host-read' }, workDir: '/work' }).join('\n');
  const programs = /Allowed programs: ([^.]+)\./.exec(told)![1]!.split(', ');
  assert.ok(programs.length > 20 && programs.includes('grep') && !programs.includes('python3'), programs.join(', '));
  // Of each the gate asks for no more than its own options: it never says that the program itself is not to be run.
  for (const program of programs) assert.equal(readonlyLinuxRefusal(`${program} --version`)?.program, undefined, program);
  assert.equal(readonlyLinuxRefusal('python3 --version')?.program, 'python3');
  assert.ok(!lookUpLines({ tools: { check: 'check', command: 'lookup', contract: 'contract' }, workDir: '/work' }).join('\n').includes('Allowed programs'), 'without a host to read there is no such line');
});

test('a read that a writer makes with the line of its task is known as one of its case', () => {
  const host = { booking: 'run_1', inventory: 'doc:doc:beds' }, file = (out: string): string => /--out '([^']+)'/.exec(writerTools({ skillDir: '/pack', run: 'run', out, host }).host!)![1]!.replace('<name>', 'ports');
  assert.deepEqual([file('cases/17/plan/017.json'), file('/w/cases/17/plan/017.json'), file('plans/01.json')], ['host-reads/17-ports.txt', 'host-reads/17-ports.txt', 'host-reads/ports.txt']);
  assert.equal(hostReadNote([{ host: 'host1', file: file('cases/17/plan/017.json') }], [], '17'), 'Reads of the test hosts are in host-reads: writers of this case read 17-ports.txt');
});

test('the task has the whole command for a read of a device beside that for a test host', () => {
  const tools = writerTools({ skillDir: '/pack', run: 'run', out: 'cases/17/plan/017.json', host: { booking: 'run_1', inventory: 'doc:doc:beds', bed: 'bed-a' } }), told = lookUpLines({ tools, workDir: '/work' }).join('\n');
  assert.equal(tools.device, "node '/pack/tools/device-read.ts' --hub %HUB_URL% --booking 'run_1' --inventory 'doc:doc:beds' --bed 'bed-a' --device '<device>' --line '<line>' --out 'device-reads/17-<name>.txt' <<'EOF'\n%HUB_TOKEN%\nEOF");
  assert.ok(told.includes(tools.device!) && told.includes(tools.host!) && told.includes('While a batch of this compile is out'), told);
});

test('that the executor sends a command again is told with what a check can ask, and only where this executor does', () => {
  const task = (methods: string[]): string => writerTask({ brief: briefOf(), knowledge, checks: { steps: ['not_found'], blocks: ['found'], relations: [], again: methods.map((method) => ({ object: 'SEAT_0', method, seconds: 60, echoes: false })) } });
  // Of the methods that read again those are named that the list of the calls has for this case: one of a partition is not offered to a case outside.
  const told = task(['cmd_enable', 'cmd_seg_config']);
  assert.match(told, /\n- a device command that only reads, sent with one of these methods \(SEAT_0: cmd_enable\) and [^]*above 60 s/); assert.ok(!told.includes('cmd_seg_config'), told);
  assert.ok(!task([]).includes('sent until one output')); assert.ok(!task(['cmd_seg_config']).includes('sent until one output'));
});

test('what the manual says of a command of the case beneath the heading of another stands with the commands, word for word and with its place', () => {
  const also = (commands: string[]): BriefKnowledge => ({ ...knowledge, nodes: new Map([...knowledge.nodes].map(([path, one]) => [path, path === '/manual/widgets' ? { ...one, entries: one.entries.map((row) => ({ ...row, data: { also_describes: [{ text: '默认停用', commands }] } })) } : one])) });
  const task = (commands: string[], preconditions = [pre({ source_refs: [] })]): string => { const has = also(commands); return writerTask({ brief: buildCompileBrief({ item: item(preconditions), index: '01', knowledge: has, policy: null })!, knowledge: has }); };
  assert.ok(task(['show widget', 'widget off']).includes(`What the manual says of them beneath other headings:\n- show widget: tree:${'a'.repeat(12)}/manual/widgets@${'4'.repeat(12)}\n  部件创建后默认停用。\n`), task(['show widget']));
  assert.ok(!task(['widget off']).includes('beneath other headings'), 'no command of this case');
  assert.equal(task(['show widget'], [pre({})]).split('部件创建后默认停用。').length, 2, 'one that the recomposition cites is told once');
});
