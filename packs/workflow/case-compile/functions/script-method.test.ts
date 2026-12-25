import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateWorkbook, generateWorkbookSet, type GenerationInput } from './generate.ts';
import { readWorkbook } from './workbook.ts';
import { readSlots, type PlanSlots } from './slots.ts';
import { checkContractShape } from './checks.ts';
import { problemsOf } from './plan-boundary.ts';
import { scriptGaps, scriptGuide, scriptGuideLines, scriptMethods } from './script-method.ts';
import { lookupMethod } from './contract-lookup.ts';
import { authoringBrief, buildCompileBrief, renderCompileBriefMd, validateCompileBrief, type BriefKnowledge } from './authoring-brief.ts';
import { methodSource } from '../testing/contract-lookup-fixture.ts';
import { assertion, BLOCK_ROOT, EXPECTED, EXPECTED_REF, fixture, plan } from '../testing/blocks.ts';
import { coreModel } from '../testing/workbook-model.ts';
import { COUNT, HELPER, SCRIPT_HEADER, SCRIPT_SHEET, SERVER, scriptFixture } from '../testing/scripts.ts';
import { purposeText } from './step-text.ts';

const run = (script: string, args?: string, keywords: Record<string, string | number> = {}, host = 'client0') => ({ object: 'bench', method: 'launch', args: [host, script, ...(args === undefined ? [] : [args])], keywords });
const read = (script: string, keywords: Record<string, string | number> = {}, host = 'client0') => ({ object: 'bench', method: 'printed', args: [host, script], keywords });
/** A plan in blocks whose last call is the one the expectation is read from. */
const scripted = (calls: Array<ReturnType<typeof run>>, scripts: unknown): PlanSlots => {
  const data = plan(calls.map((call, i) => (i < calls.length - 1 ? { kind: 'STEP', id: `step${i}`, call } : { kind: 'OBSERVE_ASSERT', id: 'observe', call, assertions: [assertion()] })));
  const slots = readSlots({ ...data, ...(scripts === undefined ? {} : { scripts }) });
  assert.ok(slots.ok, JSON.stringify(slots)); return slots.slots;
};
const input = (f: ReturnType<typeof scriptFixture>, slots: PlanSlots, autoid = 'SYN-BLOCK-1'): GenerationInput => ({ slots, fields: { ...f.fields, autoid }, contract: f.contract, profile: f.profile, plan_run: 'run_00000000000000000000000000', build: 'SYN_ORBIT_10_8_1' });
const gapsOf = (calls: Array<ReturnType<typeof run>>, scripts: unknown, f = scriptFixture()) => scriptGaps(f.contract, f.profile, scripted(calls, scripts)).map((gap) => `${gap.pointer} ${gap.message}`);

test('the two methods, the hosts and the sheet are what the rule declares, and a declaration that is not whole is none', () => {
  const declared = scriptMethods(scriptFixture().contract);
  assert.deepEqual(declared, { methods: [{ object: 'bench', method: 'launch', runs: true }, { object: 'bench', method: 'printed', runs: false }], hosts: ['client0', 'server0'], sheet: SCRIPT_SHEET, header: SCRIPT_HEADER, max_program: 400, max_seconds: 90 });
  assert.equal(scriptMethods(fixture().contract), null);
  const entries = (doc: Record<string, any>) => doc.entries.filter((row: any) => row.script_effect);
  for (const [name, change] of Object.entries({
    'no method that runs one': (doc: Record<string, any>) => { doc.runtime.block_model.script_methods.shift(); },
    'an effect that is missing': (doc: Record<string, any>) => { delete entries(doc)[1].script_effect; },
    'two different sheets': (doc: Record<string, any>) => { entries(doc)[1].script_effect.sheet = 'Other'; },
    'no hosts': (doc: Record<string, any>) => { for (const row of entries(doc)) row.script_effect.hosts = []; },
    'three columns': (doc: Record<string, any>) => { for (const row of entries(doc)) row.script_effect.headers = ['a', 'b', 'c']; },
  })) assert.equal(scriptMethods(scriptFixture(change).contract), null, name);
});

test('a plan whose scripts and calls agree has no gap; each thing that is wrong is said at its place', () => {
  assert.deepEqual(gapsOf([run('answer.py', '18612', { background: 1, timeout: 60 }, 'server0'), run('count.py', "3 'a, b'"), read('answer.py', { wait: 2 }, 'server0')], [COUNT, SERVER, HELPER]), []);
  const wrong = gapsOf([run('none.py', "'x", { timeout: 91, background: 2 }, 'dut0'), run('count.py'), read('count.py', { wait: 'soon' })], [COUNT, { ...COUNT }, { ...HELPER, name: 'a b.py' }, { ...HELPER, name: 'long.py', program: 'x'.repeat(401) }]);
  for (const words of ['/steps/0/args/0 没有测试主机“dut0”；可以运行脚本的有：client0、server0', '/steps/0/args/1 scripts 里没有“none.py”', '/steps/0/args/2 参数里的引号没有成对', '/steps/0/keywords/timeout timeout 是 1 到 90 的整数秒',
    '/steps/0/keywords/background background 只写 0 或 1', '/steps/2 前面没有在 client0 上后台运行 count.py', '/steps/2/keywords/wait wait 是 0 到 90 的整数秒', '/scripts/1/name 脚本名 count.py 重复', '/scripts/2/name 脚本名“a b.py”不对', '/scripts/3/program long.py 有 401 个字符，最多 400 个', '/scripts/3 没有步骤运行 long.py'])
    assert.ok(wrong.some((line) => line.startsWith(words)), `${words}\n${wrong.join('\n')}`);
  const plain = fixture(), none = scriptGaps(plain.contract, plain.profile, { ...scripted([run('count.py')], [COUNT]), steps: [] });
  assert.deepEqual(none.map((gap) => [gap.pointer, gap.verdict]), [['/scripts', 'fail']], 'a runner without such methods takes no script');
});

test('each thing wrong with a script is said to the model that writes the plan in English, and the Hub keeps its Chinese words', () => {
  const f = scriptFixture((doc) => { for (const row of doc.entries) if (row.script_effect) row.script_effect.max_args = 12; });
  const plans: Array<[Array<ReturnType<typeof run>>, unknown]> = [
    [[run('none.py', "'x", { timeout: 91, background: 2 }, 'dut0'), run('count.py'), read('count.py', { wait: 'soon' })], [COUNT, { ...COUNT }, { ...HELPER, name: 'a b.py' }, { ...HELPER, name: 'long.py', program: 'x'.repeat(401) }]],
    [[run('answer.py', 'y'.repeat(13), { background: 1 }, 'server0'), run('answer.py', '1', { background: 1, timeout: 60 }, 'server0'), read('answer.py', {}, 'server0'), read('answer.py', { start: 3 }, 'server0')], [SERVER, HELPER, { ...COUNT, purpose: ' ' }, { ...COUNT, name: 'odd.py', program: "print('\b')\n" }, { ...COUNT, name: 'cell.py', purpose: '=1' }]],
  ];
  const gaps = plans.flatMap(([calls, scripts]) => scriptGaps(f.contract, f.profile, scripted(calls, scripts)));
  assert.ok(gaps.length >= 18, String(gaps.length));
  for (const gap of gaps) { assert.match(gap.message, /[\u4e00-\u9fff]/); assert.doesNotMatch(gap.english, /[\u3000-\u9fff\uff00-\uffef]/, gap.english); }
  const outcomes = checkContractShape(f.subject({ ...scripted(...plans[0]!), steps: [], expects: [] })).filter((row) => row.verdict !== 'pass'), said = outcomes.flatMap(problemsOf);
  assert.ok(said.some((row) => row.message === 'there is no test host "dut0"; scripts run on client0, server0'), JSON.stringify(said.map((row) => row.message)));
  assert.ok(said.every((row) => !('english' in row)) && outcomes.some((row) => JSON.stringify(row.data).includes('没有测试主机')));
});

test('a limit is checked by the value a parameter is given, by its name or by its place', () => {
  const placed = (...args: string[]) => ({ object: 'bench', method: 'launch', args, keywords: {} }), reads = (...args: string[]) => ({ ...placed(...args), method: 'printed' });
  assert.deepEqual(gapsOf([placed('server0', 'answer.py', '18612', '60', '1'), run('count.py', "3 'a, b'"), reads('server0', 'answer.py', '2')], [COUNT, SERVER, HELPER]), []);
  assert.deepEqual(gapsOf([placed('server0', 'answer.py', '18612', '9999', '1'), placed('client0', 'count.py', '3 x', '0', '2'), placed('client0', 'count.py', '3 x', 'soon'), reads('server0', 'answer.py', '91')], [COUNT, SERVER, HELPER]), [
    '/steps/0/args/3 timeout 是 1 到 90 的整数秒', '/steps/1/args/3 timeout 是 1 到 90 的整数秒', '/steps/1/args/4 background 只写 0 或 1', '/steps/2/args/3 timeout 是 1 到 90 的整数秒', '/steps/3/args/2 wait 是 0 到 90 的整数秒']);
});

test('a script that another script starts or loads by its name is used, and one that nothing names is not', () => {
  const worker = { name: 'worker.py', purpose: '第二个客户端进程', program: "print('W')\n" };
  for (const program of ["import subprocess, sys\nsubprocess.run([sys.executable, 'worker.py'])\n", "import importlib\nimportlib.import_module('worker')\n", 'x = 1; import worker\n'])
    assert.deepEqual(gapsOf([run('count.py')], [{ ...COUNT, program }, worker]), [], program);
  const [unused, ...more] = gapsOf([run('count.py')], [COUNT, worker]);
  assert.match(unused!, /^\/scripts\/1 没有步骤运行 worker\.py，别的脚本里也没有它的名字/); assert.deepEqual(more, []);
});

test('a script may be started more than once on a host, and the step that reads it says which start it means', () => {
  const start = (host = 'server0') => run('answer.py', '18612', { background: 1, timeout: 60 }, host), reads = (which?: number) => read('answer.py', which === undefined ? {} : { start: which }, 'server0');
  assert.deepEqual(gapsOf([start(), start('client0')], [SERVER, HELPER]), []);
  assert.deepEqual(gapsOf([start(), start(), reads(1), reads(2)], [SERVER, HELPER]), []);
  assert.deepEqual(gapsOf([start(), start(), reads()], [SERVER, HELPER]), ['/steps/2 前面在 server0 上后台运行过 answer.py 2 次；用 start 写明读第几次的内容，从 1 起']);
  assert.deepEqual(gapsOf([start(), reads(2), start(), reads(3)], [SERVER, HELPER]), ['/steps/1/keywords/start start 写的是 2；前面在 server0 上后台运行过 answer.py 1 次，写 1 到 1', '/steps/3/keywords/start start 写的是 3；前面在 server0 上后台运行过 answer.py 2 次，写 1 到 2']);
  assert.deepEqual(gapsOf([start(), reads(0)], [SERVER, HELPER]), [], 'the runner reads 0 as no start named');
  const older = scriptFixture(undefined, false);
  assert.deepEqual(gapsOf([start(), start()], [SERVER, HELPER], older).map((gap) => gap.split('；')[0]), ['/steps/1 前面已经在 server0 上后台运行过 answer.py，读取内容时分不清是哪一次'], 'a runner that cannot tell them apart takes one start');
});

test('a script in the background says how long it may run: the runner ends it at its limit without a word to the case', () => {
  assert.deepEqual(gapsOf([run('answer.py', '18612', { background: 1 }, 'server0')], [SERVER, HELPER]), ['/steps/0 后台运行的 answer.py 没有写 timeout：到 30 秒就停止。写上它要运行多少秒，最多 90']);
});

test('a purpose, a program or arguments that the runner or a cell of the workbook would not take are refused in the check of the plan', () => {
  const f = scriptFixture((doc) => { for (const row of doc.entries) if (row.script_effect) row.script_effect.max_args = 12; }), of = (change: Partial<typeof COUNT>, args = '3 x') => gapsOf([run('count.py', args)], [{ ...COUNT, ...change }], f);
  assert.deepEqual(of({}), []);
  for (const [change, words] of [[{ purpose: ' ' }, '/scripts/0/purpose count.py 没有写用途'], [{ program: '\n' }, '/scripts/0/program count.py 没有程序'], [{ purpose: '=1+1' }, '/scripts/0/purpose count.py 的用途以 = 开头'],
    [{ program: "import re\nprint(re.findall('\bx', 'x'))\n" }, '/scripts/0/program count.py 的程序第 29 个字符是控制字符 U+0008'], [{ program: "x = '_x0041_'\n" }, '/scripts/0/program count.py 的程序xstring_escape']] as const) {
    const [first, ...more] = of(change); assert.ok(first!.startsWith(words), `${words}\n${first}`); assert.deepEqual(more, []);
  }
  assert.deepEqual(of({}, 'y'.repeat(13)), ['/steps/0/args/2 参数有 13 个字符，最多 12 个；长的内容放到脚本里']);
  assert.deepEqual(of({ name: '_common.py' }).slice(0, 1).map((line) => line.split(' ')[0]), ['/steps/0/args/1'], 'a name may begin with an underscore');
  assert.match(of({ name: '-x.py' }).join('\n'), /不以 - 开头/);
});

test('the check of a plan refuses a script it cannot run, at the block that asks for it', () => {
  const f = scriptFixture(), check = (slots: PlanSlots) => checkContractShape(f.subject({ ...slots, steps: [], expects: [] })).filter((row) => row.verdict !== 'pass').map((row) => row.statement);
  assert.deepEqual(check(scripted([run('count.py', '3 x')], [COUNT])), []);
  assert.match(check(scripted([run('none.py', '3 x')], [COUNT])).join('\n'), /scripts 里没有“none\.py”/);
});

test('the workbook carries each case\'s programs as written, says in one clause what each is for, and the check of the workbook reads them back', () => {
  const f = scriptFixture(), other = { ...COUNT, program: "print('another case')\n" };
  const inputs = [input(f, scripted([run('count.py', "3 'a, b'")], [COUNT])), input(f, scripted([run('answer.py', '1', { background: 1, timeout: 60 }), run('count.py')], [SERVER, HELPER, other]), 'SYN-BLOCK-2'), input(f, scripted([{ object: 'ORBIT_0', method: 'command', args: ['demo show'], keywords: {} }], undefined), 'SYN-BLOCK-3')];
  const model = coreModel(generateWorkbookSet(inputs)), sheet = model.sheets[1]!;
  assert.deepEqual([model.sheets.length, sheet.name, sheet.state], [2, SCRIPT_SHEET, 'visible']);
  assert.deepEqual(sheet.rows.map((row) => row.cells.map((cell) => cell.text)), [SCRIPT_HEADER, ...[['SYN-BLOCK-1', COUNT], ['SYN-BLOCK-2', SERVER], ['SYN-BLOCK-2', HELPER], ['SYN-BLOCK-2', other]].map(([id, script]) => { const { name, purpose, program } = script as typeof COUNT; return [id, name, purposeText(purpose, name), program]; })]);
  const ran = readWorkbook(model, inputs); assert.ok(ran.ok, JSON.stringify(ran));
  assert.deepEqual(ran.ok && ran.executions.filter((row) => row.object === 'bench').map((row) => [row.method, ...row.args]), [['launch', 'client0', 'count.py', "3 'a, b'"], ['launch', 'client0', 'answer.py', '1'], ['launch', 'client0', 'count.py']]);
  for (const [name, change] of Object.entries({
    'a changed program': (sheets: any[]) => { sheets[1].rows[1].cells[3].text += '#'; },
    'a script that is not there': (sheets: any[]) => { sheets[1].rows.pop(); },
    'a script more': (sheets: any[]) => { sheets[1].rows.push({ ...structuredClone(sheets[1].rows[1]), number: 6 }); },
    'a formula': (sheets: any[]) => { sheets[1].rows[2].cells[2].formula = '1+1'; },
    'a hidden row': (sheets: any[]) => { sheets[1].rows[1].hidden = true; },
    'a hidden sheet': (sheets: any[]) => { sheets[1].state = 'hidden'; },
    'no sheet': (sheets: any[]) => { sheets.pop(); },
  })) { const changed = structuredClone(model) as any; change(changed.sheets); assert.equal(readWorkbook(changed, inputs).ok, false, name); }
});

test('a workbook without scripts is made as before, with one sheet', () => {
  const f = scriptFixture(), slots = scripted([{ object: 'ORBIT_0', method: 'command', args: ['demo show'], keywords: {} }], undefined), model = coreModel(generateWorkbook(input(f, slots)));
  assert.equal(model.sheets.length, 1); assert.ok(readWorkbook(model, input(f, slots)).ok);
});

test('a writer is told the methods, the hosts and the limits of this runner, and nothing where it has none', () => {
  const f = scriptFixture(), guide = scriptGuide(f.contract, f.profile), text = scriptGuideLines(guide).join('\n');
  for (const words of ["bench.launch(host, script, args='', timeout=30, background=0)", 'client0, server0', 'up to 90', '"method":"printed"']) assert.ok(text.includes(words), words);
  assert.equal(/test_env|run_python|clientc/.test(text), false, 'no name of a real runner');
  // No check can see either: a plan that hands $(...) to its script, or looks for the first line of a long output, passes them all and fails on the hosts.
  assert.ok(text.includes('with nothing in it expanded') && scriptGuideLines({ ...guide!, max_output: 5000 }).join('\n').includes('of a longer one the last 5000 bytes'));
  assert.ok(text.includes('a file beside the plan file') && !text.includes('"program"'), 'a program is no string of the plan');
  assert.ok(lookupMethod(methodSource({ contract: f.contractDoc, profile: f.profileDoc, inventory: f.inventory }), 'bench.launch').includes('# Python scripts on test hosts: bench.launch'));
  const closed = { ...f.profile, allowed: f.profile.allowed.filter((call) => call.method !== 'launch') };
  assert.deepEqual([scriptGuide(f.contract, closed), scriptGuide(fixture().contract, fixture().profile), scriptGuideLines(null)], [null, null, []]);
  assert.ok(!scriptGuideLines({ ...guide!, reads: null }).join('\n').includes('"background": 1'), 'a runner that cannot read a running script is not said to');
});

test('both briefs of a case tell its writer of the scripts, and neither says a word of them where the runner has none', () => {
  const knowledge: BriefKnowledge = { root: BLOCK_ROOT, nodes: new Map(), lines: new Map() }, f = scriptFixture(), scripts = scriptGuide(f.contract, f.profile);
  const item = { id: 'item-1', fields: { autoid: 'SYN-BLOCK-1', title: '合成用例', path: ['合成文档', '合成用例'], expected_nodes: [{ reference: EXPECTED_REF, text: EXPECTED }], recomposition: { receipt: 'rec:synthetic', record: {
    test_case_identifier: { id: 'SYN-BLOCK-1' }, traceability: { source_atoms: [{ id: 'a1', kind: 'action', text: '客户端发请求', quote_ref: EXPECTED_REF }] }, test_inputs: { actions: [] }, expected_results: { slots: [] }, preconditions: [], open_issues: [] } } } };
  for (const given of [scripts, null]) {
    const first = authoringBrief(item, '01', knowledge, null, null, null, [], undefined, undefined, { scripts: given })!.text, brief = buildCompileBrief({ item, index: '01', round: 1, attemptLimit: 3, targetPlanPath: 'plans/01.json', knowledge, policy: null, scripts: given })!;
    assert.deepEqual(validateCompileBrief(brief, item), { ok: true, problems: [] });
    for (const text of [first, renderCompileBriefMd(brief)]) assert.equal(text.includes('Python scripts on test hosts: bench.launch'), given !== null);
  }
});
