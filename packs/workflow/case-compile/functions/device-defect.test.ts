import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { BriefKnowledge } from './authoring-brief.ts';
import { failedTheSame, settleFindings, type DeviceDefect } from './device-defect.ts';
import { stepsOfLog, type CaseRun } from './device-runs.ts';
import type { Specification } from './specification.ts';

const stamped = (minute: number, lines: readonly string[]): string => lines.map((line) => `2026-12-19 08:${String(minute).padStart(2, '0')}:07 ${line}`).join('\n');
interface Told { minute?: number; limit?: string; port?: number; age?: number; asks?: string; command?: string; host?: string[]; more?: string[] }
/** A runner log with one failed check: the window has another limit than the text the check asks for. */
const logOf = ({ minute = 1, limit = '16384', port = 40112, age = 11, asks = '17000', command = 'show widget', host = [], more = [] }: Told = {}): string => stamped(minute, [
  '***********************    case discription    ***********************', '#######   step2: set up', 'seat1 - sends command in config: widget limit 17000', 'client1 executes command: probe seat1', ...(host.length ? ['#### Success Num 1: successed to find sent in : ', ...host] : []),
  '#######   step3: read', `seat1 - sends command in enable: ${command}`, `#### Fail Num 1: fail to find ${asks} in: `, command, 'name  client            limit  age', `w1    192.0.2.1 ${port}   ${limit}  ${age}(s)`, 'DEMO#', ...more,
  '#######   step4: undo', 'seat1 - sends command in config: no widget', '################# The failed check point num:   1   ####', `#### Fail Num 1: fail to find: ${asks}`]);
const planOf = (over: { steps?: Array<[object: string, line: string]>; scripts?: unknown[] } = {}) => ({ item: 'i1', handling: 'plan', slots: { plan: [{ text: '合成', data: { bucket: 'bed', blocks: [], replacements: [], fidelity: { judged: 'once' }, ...(over.scripts ? { scripts: over.scripts } : {}),
  steps: (over.steps ?? [['seat1', 'widget limit 17000'], ['client1', 'probe seat1'], ['seat1', 'show widget']]).map(([object, line]) => ({ object, method: 'cmd', args: [line], keywords: {} })), expects: [] } }] } });
const entry = (statement: string) => ({ statement, reference: `tree:${'a'.repeat(64)}/commands/show/widget@${'b'.repeat(64)}` });
const knowledge = (statement = 'show widget\n  Display the windows.'): BriefKnowledge => ({ root: 'a'.repeat(64), lines: new Map(), nodes: new Map([
  ['/commands', { path: '/commands', children: [{ name: 'show', path: '/commands/show' }, { name: 'widget', path: '/commands/widget' }], entries: [] }], ['/commands/show', { path: '/commands/show', children: [{ name: 'widget', path: '/commands/show/widget' }], entries: [] }],
  ['/commands/show/widget', { path: '/commands/show/widget', children: [], entries: [entry(statement)] }], ['/commands/widget', { path: '/commands/widget', children: [], entries: [entry('widget limit <int>')] }]]) });
const AUTHOR = ['把上限改为 17000 后查看窗口', '显示上限 17000'];

type Run = [autoid: string, returns: string, log: string, plan?: unknown];
/** What becomes of a finding of the case c1 in its run rework-2, after these other runs. */
async function settle(last: string, others: Run[] = [], over: { authored?: readonly string[]; plan?: unknown; knowledge?: BriefKnowledge; specifications?: Specification[]; before?: string } = {}): Promise<DeviceDefect | null | undefined> {
  const root = await mkdtemp(join(tmpdir(), 'device-defect-'));
  try {
    const runs: CaseRun[] = [];
    for (const [autoid, returns, log, plan] of [['c1', 'rework-2/returns-1', last, over.plan], ...others] as Run[]) {
      const files = { log: join(returns, `${autoid}.txt`), plan: join(dirname(returns), 'plans-1', `${autoid}.json`) };
      for (const [file, text] of [[files.log, log], [files.plan, JSON.stringify(plan ?? planOf())]] as const) { await mkdir(join(root, dirname(file)), { recursive: true }); await writeFile(join(root, file), text); }
      runs.push({ case: autoid, round: 1, verdict: 'fail', returns, ...files, steps: stepsOfLog(log)! });
    }
    return (await settleFindings({ root, runs, knowledge: over.knowledge ?? knowledge(), specifications: over.specifications ?? [], findings: [{ case: 'c1', returns: 'rework-2/returns-1', before: over.before ?? 'returns-1', authored: over.authored ?? AUTHOR }] })).get('c1');
  } finally { await rm(root, { recursive: true, force: true }); }
}
const FIRST: Run = ['c1', 'returns-1', logOf()], AGAIN = logOf({ minute: 40, port: 51873, age: 9 });

test('a finding is a defect when the same plan failed twice on the check with the same answer, the value has a source and no other answer to the command has it', async () => {
  const defect = await settle(AGAIN, [FIRST, ['c2', 'returns-1', logOf({ limit: '4096' })]]);
  assert.deepEqual({ ...defect, answer: defect!.answer.split('\n') }, { command: 'show widget', on: 'seat1', text: '17000', expected: ['17000'], source: { from: 'author', words: AUTHOR[0] }, runs: 3, returns: ['returns-1', 'rework-2/returns-1'], log: 'rework-2/returns-1/c1.txt',
    answer: stamped(40, ['#### Fail Num 1: fail to find 17000 in: ', 'show widget', 'name  client            limit  age', 'w1    192.0.2.1 51873   16384  9(s)', 'DEMO#']).split('\n') }, 'the time, the port and the age are others in every run');
});

test('one run is not enough: the finding waits for a second run of the same plan, and that of another plan is none', async () => {
  assert.equal(await settle(logOf()), null);
  assert.equal(await settle(AGAIN, [['c1', 'returns-1', logOf(), planOf({ steps: [['seat1', 'widget limit 17000'], ['seat1', 'show widget']] })]]), null);
});

test('where one of the conditions is missing nothing holds: an answer that differs, a value without a source, and a value that another answer has', async () => {
  assert.equal(await settle(logOf({ minute: 40, limit: '8192' }), [FIRST]), undefined, 'the device did not answer the same');
  assert.equal(await settle(AGAIN, [FIRST], { authored: ['查看窗口', '与实际一致'] }), undefined, 'nobody but the plan says 17000');
  const other = logOf({ command: 'show widget all', limit: '17000', asks: '9999' });
  assert.equal(await settle(AGAIN, [FIRST, ['c2', 'returns-1', other]]), undefined, 'the device can print it: another case has it');
  assert.equal(await settle(AGAIN, [FIRST, ['c2', 'returns-1', logOf({ command: 'show gadget', limit: '17000', asks: '9999' })]]) !== undefined, true, 'the answer to another command says nothing of this one');
  assert.equal(await settle(logOf({ asks: '17', limit: '16' }), [['c1', 'returns-1', logOf({ asks: '17', limit: '16' })]], { authored: ['第 17 条：显示上限 17'] }), undefined, 'a small number stands in a sentence by chance');
  assert.equal(await settle(logOf({ asks: 'w1', minute: 40 }), [['c1', 'returns-1', logOf({ asks: 'w1' })]], { authored: ['显示 w1'] }), undefined, 'the answer lacks no word of the check');
  const counted = (text: string): [string, Run[]] => [logOf({ asks: `${text} 3 times`, minute: 40 }), [['c1', 'returns-1', logOf({ asks: `${text} 3 times` })]]];
  assert.equal(await settle(...counted('w1'), { authored: ['w1 is listed 3 times'] }), undefined, 'the answer has the text, only not so often');
  assert.deepEqual((await settle(...counted('w9'), { authored: ['w9 is listed 3 times'] }))?.expected, ['w9'], 'the number that the log puts behind a text that is counted is no part of it');
});

test('the value may stand in what the manual or a bound specification says of the command that was read, and nowhere else in them', async () => {
  const silent = { authored: ['查看窗口', '与实际一致'] }, spec = (text: string): Specification => ({ reference: `src:${'d'.repeat(64)}`, document: '合成规格.md', path: 'sources/evidence', bytes: 1, text });
  assert.deepEqual((await settle(AGAIN, [FIRST], { ...silent, knowledge: knowledge('show widget\n  The limit is 17000 unless it is set.') }))?.source, { from: 'manual', words: 'The limit is 17000 unless it is set.', reference: entry('').reference });
  assert.deepEqual((await settle(AGAIN, [FIRST], { ...silent, specifications: [spec('# 合成规格\n\nshow widget\n\n列出窗口，上限默认 17000。\n')] }))?.source, { from: 'specification', words: '列出窗口，上限默认 17000。', reference: `src:${'d'.repeat(64)}`, document: '合成规格.md', line: 5 });
  assert.equal(await settle(AGAIN, [FIRST], { ...silent, specifications: [spec('# 合成规格\n\n内存 32G 时最多 17000 个网桥。\n\nshow widget\n\n列出窗口。\n')] }), undefined, 'the number stands there for another thing');
});

test('a test host is a source for what it has measured, not for a value that the plan itself had set', async () => {
  const silent = ['查看窗口', '与实际一致'], measured = { asks: '1811', host: ['probe seat1', 'sent 1811 octets', 'client1# '] }, runs: Run[] = [['c1', 'returns-1', logOf(measured)]];
  assert.deepEqual((await settle(logOf({ ...measured, minute: 40 }), runs, { authored: silent }))?.source, { from: 'host', words: 'sent 1811 octets', on: 'host client1', command: 'probe seat1' });
  const set = planOf({ steps: [['seat1', 'widget limit 1811'], ['client1', 'probe seat1'], ['seat1', 'show widget']] });
  assert.equal(await settle(logOf({ ...measured, minute: 40 }), [[...runs[0]!.slice(0, 3), set] as unknown as Run], { authored: silent, plan: set }), undefined);
});

test('what a script or a command line of the plan can print on a test host is no word of the device', async () => {
  const read = (minute: number): string => stamped(minute, ['***********************    case discription    ***********************', '#######   step2: ask', 'client1 executes command: probe seat1', '#### Fail Num 1: fail to find REFUSED_WINDOW in: ', 'probe seat1', 'reset code 0', 'client1# ', '################# The failed check point num:   1   ####']);
  const authored = ['超过上限时给出 REFUSED_WINDOW'], steps: Array<[string, string]> = [['client1', 'probe seat1']];
  assert.equal((await settle(read(40), [['c1', 'returns-1', read(1), planOf({ steps })]], { authored, plan: planOf({ steps }) }))?.expected.join(), 'REFUSED_WINDOW', 'a program of the host shows what the device did');
  const scripts = [{ name: 'p.py', purpose: '合成', program: 'print("REFUSED_WINDOW" if code == 7 else "reset code 0")' }];
  assert.equal(await settle(read(40), [['c1', 'returns-1', read(1), planOf({ steps, scripts })]], { authored, plan: planOf({ steps, scripts }) }), undefined);
  assert.equal(await settle(read(40), [['c1', 'returns-1', read(1), planOf({ steps })], ['c2', 'returns-1', stamped(3, ['client2 executes command: other', '#### Success Num 1: successed to find REFUSED_WINDOW in : ', 'other', 'reset REFUSED_WINDOW'])]], { authored, plan: planOf({ steps }) }), undefined, 'another host has seen it');
});

test('two answers are the same when they differ in times, ports, ids and counters alone, and never where the value of the check may stand', () => {
  const same = (one: string[], other: string[], text: string): boolean => failedTheSame({ text, command: 'show widget' }, ...[one, other].map((lines, n) => stamped(n, ['seat1 - sends command in enable: show widget', `#### Fail Num 1: fail to find ${text} in: `, ...lines, 'DEMO#'])) as [string, string]);
  for (const [one, other] of [
    ['up since 2026-12-19 07:49:14, for 12 sec', 'up since 2026-12-20 01:02:03, for 9 sec'], ['reply from 192.0.2.7:40112 in 4 msec', 'reply from 192.0.2.7:51873 in 0 msec'], ['client 2001:db8::7 port 40112, id: 75', 'client 2001:db8::7 port 512, id: 39683'],
    ['cookie 95ddd53fd4ee1c33010000006b22', 'cookie 8cc0a011e1043f7d010000006b23'], ['frames refused : 0 4 0', 'frames refused : 0 5 0'],
  ]) assert.equal(same([one!], [other!], 'closed'), true, one);
  for (const [one, other, text] of [['window is open', 'window is shut', 'closed'], ['limit 16384', 'limit 65535', '17000'], ['frames refused : 0 4 0', 'frames refused : 0 5 0', 'frames refused : 7'], ['address 2001:db8:1:2::7', 'address 2001:db8:1:3::7', 'closed'], ['a row', 'a row\nand one more', 'closed']] as const) assert.equal(same(one.split('\n'), other.split('\n'), text), false, one);
});
