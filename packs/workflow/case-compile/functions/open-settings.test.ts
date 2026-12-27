import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { CommandPolicy } from './generated/skills/command-tools/command-check/command-policy.ts';
import { lockedTree } from './generated/skills/command-tools/command-check/catalog-selection.ts';
import type { RunStep } from './last-round.ts';
import { leftOpen, openAtEnd, openFor, openSettings, type CommandReader, type PlanOf } from './open-settings.ts';
import type { CaseView } from './round-position.ts';

const HOME = process.cwd(), RUN = { run: 'run_p', root: 'r'.repeat(64) };
const POLICY = { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [{ source_prefix: '/commands', inverse_prefix: '/commands/no' }, { source_prefix: '/commands/no', inverse_prefix: '/commands' }], configuration_access: ['config'] } satisfies CommandPolicy;
type Param = { name: string; type: string; description?: string };
const string = (description = ''): Param => ({ name: 'arg', type: 'string', description }), int: Param = { name: 'arg', type: 'int', description: 'The value must be 1~5' };
/** The commands of a product that does not exist, by the words of their paths. */
const COMMANDS: Record<string, Param[]> = {
  'widget rule': [string('Rule name'), int, string('Rule value'), int], 'widget extra on': [], 'widget extra off': [], 'widget cache': [string('"on": keep the answers; "off": keep none')], 'widget limit': [int], 'gadget on': [], 'no widget extra': [],
  'show widget rule': [], 'show widget log': [], 'show clock': [],
};
function nodes(): Record<string, unknown>[] {
  const paths = new Set(['/commands', ...Object.keys(COMMANDS).flatMap((words) => words.split(' ').map((_, n, all) => `/commands/${all.slice(0, n + 1).join('/')}`))]);
  return [...paths].map((path) => {
    const words = path.split('/').slice(2), params = COMMANDS[words.join(' ')], children = [...paths].filter((other) => dirname(other) === path).map((other) => ({ name: other.split('/').at(-1), path: other }));
    return { path, children, entries: params ? [{ kind: 'definition', data: { words, signatures: [{ params, access: { name: words[0] === 'show' ? 'read' : 'config' } }] } }] : [] };
  });
}
const rows = (): unknown[] => { const all = nodes(); return [{ schema: 'run-knowledge@1', ...RUN, nodes: all.length }, ...all]; };
const reader = (): CommandReader => { const tree = lockedTree(rows(), RUN); assert.ok(typeof tree !== 'string', String(tree)); return { tree, policy: POLICY, toDevice: (object) => object.startsWith('dut') }; };

/** A plan, a line a step: the device, the command, and behind an arrow what a check looks for in the output. */
const steps = (...lines: string[]): RunStep[] => lines.map((text, n) => {
  const [sent = '', seeks] = text.split(' => '), [object = '', ...words] = sent.split(' ');
  return { at: n + 1, name: String(n + 1), own: String(n + 1), call: `${object}.cmd`, line: words.join(' ').replace(' [cleanup]', ''), wait: false, file: null, cleanup: text.includes('[cleanup]'), cell: null, checks: seeks === undefined ? [] : [{ index: 1, text: seeks, op: 'found', summary: '' }] };
});
const AUTHOR = 'widget rule r1 5 a.example 2, then ask for the name', SEEN = 'dut0 show widget log => rule r1 hit';
const plan = (autoid: string, ...lines: string[]): PlanOf => ({ autoid, steps: steps(...lines), author: AUTHOR });
const FAILED = plan('x', 'dut0 widget rule r1 5 a.example 2', 'host1 ask a.example => none');
const open = (passed: PlanOf[], failed: PlanOf = FAILED) => openSettings(failed, passed, reader())?.map(({ line, objects, set_by }) => `${line} on ${objects.join('+')} by ${set_by.join('+')}`) ?? 'nothing to compare with';

test('a switch that a passed plan of the same command sets is open for a plan without it, on each device where it is not set', () => {
  const both = plan('a', 'dut0 widget extra on', 'dut1 widget extra on', 'dut0 widget rule r1 5 a.example 3', SEEN);
  assert.deepEqual(open([both, plan('b', 'dut0 widget extra on', 'dut1 widget extra on', 'dut0 widget rule r9 3 b.example 2', 'dut0 show widget log => rule r9 hit')]), ['widget extra on on dut0+dut1 by a+b']);
  assert.deepEqual(open([both], plan('x', 'dut0 widget extra on', ...['dut0 widget rule r1 5 a.example 2'])), ['widget extra on on dut1 by a'], 'the failed plan has it on the other device');
  // Names, numbers and addresses make no switch, and neither does what is undone or taken back at the end. A value that the tree lists does.
  assert.deepEqual(open([plan('a', 'dut0 widget limit 5', 'dut0 no widget extra', 'dut0 widget cache on', 'dut0 widget extra off [cleanup]', 'dut0 widget rule r1 5 a.example 2', SEEN)]), ['widget cache on on dut0 by a']);
});

test('a switch falls away by a plan of the same kind that passed without it, and only where the function was at work in that run', () => {
  const sets = plan('a', 'dut0 widget extra on', 'dut0 widget rule r1 5 a.example 2', SEEN), without = (kind: number, seen: string) => plan('b', `dut0 widget rule r1 ${kind} a.example 4`, seen);
  assert.deepEqual([open([sets, without(5, SEEN)]), open([sets, without(3, SEEN)])], [[], ['widget extra on on dut0 by a']], 'the kind is the first listed value or small number, whatever the later ones are');
  // It passed and shows nothing of the function: its checks read a host alone, another command, or what the plan itself had configured.
  for (const seen of ['host1 ask a.example => none', 'dut0 show clock => 12:00', 'dut0 show widget rule => r1']) assert.deepEqual(open([sets, without(5, seen)]), ['widget extra on on dut0 by a'], seen);
  assert.equal(open([plan('a', 'dut0 widget extra on', 'dut0 widget rule r1 5 a.example 2', 'host1 ask a.example => none')]), 'nothing to compare with', 'nor does such a plan open one');
});

// Over the records of two compiles (2026-12-25) none open and nothing to compare with were one answer, and a case whose author had named no command counted as one that lacks nothing.
test('that there is nothing to compare with is an answer of its own: no passed plan tests the same command, or the author names none that the plan sends', () => {
  const sets = plan('a', 'dut0 widget extra on', 'dut0 widget rule r1 5 a.example 2', SEEN);
  assert.equal(open([]), 'nothing to compare with');
  assert.equal(open([{ ...plan('a', 'dut0 widget extra on', 'dut0 gadget on', 'dut0 show widget log => gadget'), author: 'gadget on' }]), 'nothing to compare with');
  assert.equal(open([sets], { ...FAILED, author: '检查设备的计数' }), 'nothing to compare with');
  assert.deepEqual(open([plan('a', 'dut0 widget rule r1 5 a.example 2', SEEN)]), []);
});

test('a word of a command that stands beside Chinese characters without a blank is one, and a part of a longer word is none', () => {
  const sets = plan('a', 'dut0 widget extra on', 'dut0 widget rule r1 5 a.example 2', SEEN);
  assert.deepEqual(open([sets], { ...FAILED, author: '配置widget rule，等级为5' }), ['widget extra on on dut0 by a']);
  assert.equal(open([sets], { ...FAILED, author: 'widgets and rules' }), 'nothing to compare with');
});

test('the same command with another value is no missing switch: that is what the test cases differ in', () => {
  const sets = (...lines: string[]) => plan('a', ...lines.map((line) => `dut0 ${line}`), 'dut0 widget rule r1 5 a.example 2', SEEN), own = (...lines: string[]) => plan('x', ...lines.map((line) => `dut0 ${line}`), 'dut0 widget rule r1 5 a.example 2', 'host1 ask a.example => none');
  assert.deepEqual([open([sets('widget cache on')], own('widget cache off')), open([sets('widget extra on')], own('widget extra off'))], [[], []]);
  assert.deepEqual([open([sets('widget cache on')], own('widget extra off')), open([sets('widget cache on')], own())], [['widget cache on on dut0 by a'], ['widget cache on on dut0 by a']]);
});

/** A compile with one case that failed and one that passed, each with its rounds, in a work folder that is the working directory for as long as the test runs. */
async function compile(t: TestContext, failures: number, own: string[], other: string[]) {
  const root = await mkdtemp(join(tmpdir(), 'open-settings-')), put = async (file: string, value: unknown) => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, typeof value === 'string' ? value : JSON.stringify(value)); };
  t.after(async () => { process.chdir(HOME); await rm(root, { recursive: true, force: true }); });
  process.chdir(root);
  const call = (line: string) => { const [object, ...words] = line.split(' => ')[0]!.split(' '); return { object, method: object === 'host1' ? 'cmd' : 'cmd_config', args: [words.join(' ')], keywords: {} }; };
  const planned = (item: string, lines: string[]) => ({ item, slots: { plan: [{ data: { steps: lines.map(call), expects: lines.flatMap((line, n) => (line.includes(' => ') ? [{ after: n + 1, text: line.split(' => ')[1] }] : [])) } }] } });
  const log = (lines: string[], passed: boolean) => [...lines.flatMap((line, n) => { const { object, args } = call(line), seeks = line.split(' => ')[1]; return [`#######   step${n + 2}: `, object === 'host1' ? `host1 executes command: ${args[0]}` : `192.0.2.70 - sends command in config: ${args[0]}`, ...(seeks ? [`${passed ? '#### Success Num 1: successed to find' : '#### Fail Num 1: fail to find'} ${seeks} in : `, args[0], passed ? seeks : 'other', 'DUT#'] : [])]; }), ...(passed ? [] : ['#### Fail Num 1: fail to find: ' + lines.at(-1)!.split(' => ')[1]])].map((line) => `2026-12-25 08:00:00 ${line}`).join('\n');
  const rounds = Array.from({ length: failures }, (_, n) => (n === 0 ? '.' : `rework-${n}`)), ids = ['990000000000001000', '990000000000001001'] as const;
  for (const [n, round] of rounds.entries()) {
    const ran = [[ids[0], own, false], ...(n === 0 ? [[ids[1], other, true] as const] : [])] as const;
    await put(join(round, 'open-compile.json'), { build: 'b1' });
    for (const [autoid, lines, passed] of ran) { const index = autoid.slice(-1); await put(join(round, 'plans-1', `${index}.json`), planned(`doc:${index}`, lines)); await put(join(round, 'returns-1', autoid, 'log.txt'), log(lines, passed)); await put(join(round, 'plan-run', 'items', `${index}.json`), { id: `doc:${index}`, fields: { autoid, title: '合成', path: ['合成脑图', '合成'], priority: 'P1', steps: [{ text: `配置${AUTHOR}`, expected: ['合成预期'] }], expected: [], source_atoms: [] } }); }
    await put(join(round, 'returns-1', 'index.json'), { schema: 'device-returns@1', format: 3, run: `run_m${n}`, jobs: [{ outcome: 'effective', plan_run: 'run_p', rows: ran.map(([autoid, , passed]) => ({ item: autoid, verdict: passed ? 'pass' : 'fail', log: join(autoid, 'log.txt'), sessions: {} })) }] });
    await put(join(round, 'notes', '0.json'), { round: n + 1, cases: { [ids[0]]: { judged: '合成判断', remedy: '合成下一步', attribution: 'target_side', defect_candidate: { repro: '合成复现', expected: '合成预期', actual: 'other', in_force: 'rule r1' } } } });
  }
  const planDir = join(rounds.at(-1)!, 'plan-run');
  await put(join(planDir, 'run.json'), { ...RUN, command_policy: POLICY });
  await put(join(planDir, 'sources', 'profile.json'), { allowed: [{ object: 'dut0', method: 'cmd_config', parameters: { cmd: 'device_cli' } }, { object: 'host1', method: 'cmd', parameters: { cmd: 'host_shell' } }] });
  await put(join(planDir, 'knowledge', 'nodes.jsonl'), rows().map((row) => JSON.stringify(row)).join('\n') + '\n');
  const cases = ids.map((autoid, n): CaseView => ({ k: `0${n}`, autoid, title: '合成', plan: { index: String(n), item: `doc:${n}` }, stage: n === 0 ? 'excluded' : 'ready', ...(n === 0 ? { prior: rounds.map((round) => ({ plans: join(round, 'prior-plans'), returns: join(round, 'returns-1'), notes: join(round, 'notes') })) } : {}) }));
  return { cases, state: { plan_dir: planDir, plan_history: rounds.slice(0, -1).map((round, n) => ({ run: `run_p${n}`, dir: join(round, 'plan-run') })), cases }, returns: join(rounds.at(-1)!, 'returns-1') };
}
const RULE = 'dut0 widget rule r1 5 a.example 2', ASKED = 'host1 ask a.example => none';

test('the passed cases of the compile are asked for the plan of a failed run, by what the items of the plan run hold of their authors, and a case that is itself a defect bears no witness', async (t) => {
  const made = await compile(t, 1, [RULE, ASKED], ['dut0 widget extra on', RULE, SEEN]), [failed, passed] = made.cases as [CaseView, CaseView], switches = [{ line: 'widget extra on', objects: ['dut0'], set_by: [passed.autoid] }];
  assert.deepEqual(await openFor(made.state, failed, made.returns), switches);
  assert.deepEqual([[...(await openAtEnd(made.state)).values()], await leftOpen(made.state)], [[], []], 'the case has not ended without a solution');
  failed.excluded = '模型未找到解决方案：测试执行 3 轮仍未通过（最后一轮判定：未通过）';
  assert.deepEqual([[...(await openAtEnd(made.state)).values()], await leftOpen(made.state)], [[switches], [{ autoid: failed.autoid, title: '合成', settings: [{ line: 'widget extra on', objects: ['dut0'] }] }]]);
  passed.device_defect = { expected: '合成', actual: 'other', repro: '合成', runs: 3, failed: 3, returns: 'returns-1', plan: 'plans-1/1.json' };
  assert.deepEqual([await openFor(made.state, failed, made.returns), [...(await openAtEnd(made.state)).values()], await leftOpen(made.state)], [null, [null], []]);
  const none = await compile(t, 1, ['dut0 widget extra on', RULE, ASKED], ['dut0 widget extra on', RULE, SEEN]);
  assert.deepEqual(await openFor(none.state, none.cases[0]!, none.returns), []);
  await rm(join(none.state.plan_dir, 'knowledge', 'nodes.jsonl'));
  assert.equal(await openFor(none.state, none.cases[0]!, none.returns), null, 'without a command tree nobody can look');
});
