import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { testBedProjection } from '../testing/test-bed-projection.ts';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { DeviceReadResult } from '../../../../contracts/src/pack.ts';
import { deviceReadClaims } from '../../../../hub/runs/engine/observations.ts';
import { localMinute } from '../functions/text.ts';
import { assertEnglish } from '../testing/english.ts';
import { main, readClaim } from './device-read.ts';
import { main as hostRead } from './host-read.ts';
import { hubTools, NotReady, type CallTool, type ToolAnswer } from './open-compile.ts';

const BOOKING = 'run_0' + 'a'.repeat(25);
const observation = (output: string | null, truncated = false) => ({ run: { run: 'run_0' + 'b'.repeat(25), device_reads: [{ statement: { text: '在 bed-a/dev0 上读“show widget name”：设备输出 2 行', data: { label: 'bed-a/dev0', line: 'show widget name', has_output: output !== null, output, truncated, withheld: false } }, qualifier: { epistemic: 'verified', provenance: 'observed', marks: ['target_reported', 'local_ops_not_excluded'], collected_at: '2026-01-02T03:04:05.000Z' } }] } });
const unknown = { run: { run: 'run_0' + 'b'.repeat(25), device_reads: [{ statement: { text: '没有读设备：这台执行器没有声明可以按请求读设备。下一步：管理员声明后重试', verdict: 'inconc', data: { sent: false } }, qualifier: { epistemic: 'verified', marks: [] } }] } };
/** What the Hub says of a read, by its own function. */
const said = (answer: Partial<NonNullable<DeviceReadResult['answer']>> | null, more: Partial<DeviceReadResult> = {}) => ({ run: { run: 'run_0' + 'b'.repeat(25), device_reads: deviceReadClaims([{ inventory: 'a'.repeat(64), device: '/beds/0/devices/0', label: 'bed-a/dev0', line: 'show widget name', sent: true, missing: null, ...more,
  answer: answer && { has_output: true, output: null, truncated: false, withheld: false, anomaly: null, observed_at: '2026-01-02T03:04:05.000Z', reference: `src:${'c'.repeat(64)}`, text_reference: null, ...answer } }], '2026-01-02T03:04:05.000Z') } });
async function capture(run: () => Promise<number>) {
  const write = process.stdout.write.bind(process.stdout), err = process.stderr.write.bind(process.stderr); let out = '', errors = '';
  process.stdout.write = ((chunk: string) => { out += chunk; return true; }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string) => { errors += chunk; return true; }) as typeof process.stderr.write;
  try { return { code: await run(), out, errors }; } finally { process.stdout.write = write; process.stderr.write = err; }
}
const answering = (answer: ToolAnswer | Error, seen: Array<{ name: string; args: Record<string, unknown> }> = []) => (): CallTool => async (name, args) => { seen.push({ name, args }); testBedProjection(args); if (answer instanceof Error) throw answer; return answer; };

test('the claim that carries the device words is read, and so is one of a command that printed nothing', () => {
  assert.deepEqual(readClaim(said({ output: 'name  size\nwidget-a  1', truncated: true })), { output: 'name  size\nwidget-a  1', truncated: true, observed: '2026-01-02T03:04:05.000Z' });
  // A search that finds nothing prints nothing. A writer that looked for a service on a host was told that the host was not read.
  assert.deepEqual(readClaim(said({ has_output: false })), { output: '', truncated: false, observed: '2026-01-02T03:04:05.000Z' });
});

test('a claim without an output says why there is none: in the words of the Hub for people, and in English for the model that asked', () => {
  const missing = { fact: '“show widget name”这一读连续三次没有取得完整应答', next_action: '稍后再读一次' };
  for (const [claim, why, english] of [
    [said(null, { sent: false, missing }), /^没有读设备：.*稍后再读一次$/, /^the Hub did not send it: ".*没有取得完整应答"$/],
    [said(null, { missing }), /^没有读成：.*稍后再读一次$/, /^the Hub sent it and got no output that it can show: ".*没有取得完整应答"$/],
    [said({ has_output: false, anomaly: '目标给出的输出不是文字' }, { missing }), /^没有读成：/, /^the Hub sent it and got no output that it can show: "/],
    [said({ withheld: true }), /凭据扫描扣住了/, /^there is an output, and the Hub holds it back because its scan for credentials/],
    [unknown, /^没有读设备：这台执行器没有声明/, /^the Hub did not send it: ".*没有声明可以按请求读设备/],
    [null, /^Hub 的答复里没有这条命令的设备输出$/, /^the answer of the Hub has no output of it$/],
  ] as Array<[Record<string, unknown> | null, RegExp, RegExp]>) {
    const got = readClaim(claim);
    assert.ok('why' in got, JSON.stringify(claim));
    assert.match(got.why, why); assert.match(got.english, english); assertEnglish(got.english);
  }
});

test('a read is one start_run of the test-bed read action, and the output is kept under a header that says what it is', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'device-read-')), out = join(dir, 'not yet there', 'show-widget-name.txt'), seen: Array<{ name: string; args: Record<string, unknown> }> = [];
  const got = await capture(() => main(['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--device', 'dev0', '--line', ' show widget name ', '--inventory', 'doc:doc:bed-topology', '--out', out, '--bed', 'bed-a'], async () => 'synthetic-token-1234', answering({ failed: false, text: '合成', envelope: observation('name  size\nwidget-a  1', true) }, seen)));
  assert.equal(got.code, 0);
  assert.deepEqual(seen, [{ name: 'start_run', args: { pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:bed-topology' } }, predecessor: BOOKING, parameters: { action: 'read', booking: BOOKING, device: 'dev0', line: 'show widget name', bed: 'bed-a' } } }]);
  const [first, ...printed] = got.out.split('\n');
  assert.deepEqual(JSON.parse(first!), { read: true, file: out, line: 'show widget name', device: 'dev0', lines: 2, chars: 22, truncated: true });
  assert.equal(printed.join('\n'), 'name  size\nwidget-a  1\n', 'a short answer is printed as well');
  const kept = await readFile(out, 'utf8');
  const head = kept.split('\n').slice(0, 2), output = kept.split('\n').slice(2).join('\n');
  assert.deepEqual([output, head.every((line) => line.startsWith('# ')), ['dev0', '"show widget name"', '2026-01-02T03:04:05.000Z', 'cut'].filter((fact) => !head[0]!.includes(fact))], ['name  size\nwidget-a  1\n', true, []], kept);
  const other = await capture(() => main(['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--device', 'dev0', '--line', 'show widget name', '--inventory', 'doc:doc:other-topology', '--out', join(dir, 'other.txt')], async () => 'synthetic-token-1234', answering({ failed: false, text: '合成', envelope: observation('widget-a') }, seen)));
  assert.equal(other.code, 0, other.errors);
  assert.deepEqual(seen[1]!.args.inputs, { inventory: { external: 'doc:doc:other-topology' } });
  assert.equal(got.out.includes('synthetic-token-1234') || kept.includes('synthetic-token-1234'), false);
});

// compile-flow.js runs this tool for people (--people yes), writes `why` into the reason a compile stops with and shows its failure line: both stay in Chinese. A writer reads English alone.
test('a read that cannot be made is said in one line with exit 0: the words of the Hub for people, what was not read in English for a model', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'device-read-'));
  const argv = (out: string) => ['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--device', 'dev0', '--line', 'show widget name', '--inventory', 'doc:doc:bed-topology', '--out', out];
  for (const [name, answer, why, reason] of [
    ['no-read', { failed: false, text: '合成', envelope: unknown }, /^没有读设备：这台执行器没有声明可以按请求读设备/, 'the Hub did not send it: "'],
    ['refused', { failed: true, text: '运行没有开出来\n第二行', envelope: { errors: [{ code: 'test-bed.not_holder', message: '这台设备不是当前账户预订的', fix: '先预订' }] } }, /这台设备不是当前账户预订的/, 'the Hub refused the call: "这台设备不是当前账户预订的；下一步：先预订"'],
    ['down', new NotReady('Hub 45 秒内没有答复 start_run；读运行列表确认有没有开出运行，再重跑本工具', undefined, undefined, 'the Hub did not answer within 45 seconds'), /^Hub 45 秒内没有答复 start_run/, 'the Hub did not answer within 45 seconds'],
  ] as Array<[string, ToolAnswer | Error, RegExp, string]>) {
    const out = join(dir, name + '.txt');
    const own = await capture(() => main(argv(join(dir, name + '-own.txt')), async () => 'synthetic-token-1234', answering(answer)));
    const got = await capture(() => main([...argv(out), '--people', 'yes'], async () => 'synthetic-token-1234', answering(answer)));
    assert.equal(got.code, 0, name);
    assert.deepEqual(JSON.parse(own.out), { read: false, why: (JSON.parse(got.out) as { english: string }).english });
    const said = JSON.parse(got.out) as { read: boolean; why: string; english: string };
    assert.equal(said.read, false); assert.match(said.why, why);
    assertEnglish(said.english, name); assert.ok(said.english.startsWith(`"show widget name" was not read on device dev0: ${reason}`), said.english);
    assert.equal(await readFile(out + '.why', 'utf8'), said.why + '\n');
    assert.equal(existsSync(out), false, name);
  }
});

// The Hub says that a job is at work, and not how long it takes: while one batch of a compile ran for 79 minutes its writers sent 96 reads (2026-12-26).
test('a read that the Hub does not send while a batch of the compile is out says when that went out, and until about when it runs by what the runs before took, or how long a job may run', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'device-read-out-')), before = process.cwd(), minute = 60_000, now = Date.now(), at = (minutes: number): string => new Date(now + minutes * minute).toISOString(), PLAN = 'run_01planplanplanplanplan00';
  process.chdir(dir); t.after(() => process.chdir(before));
  const put = async (name: string, value: unknown): Promise<void> => { await mkdir(dirname(name), { recursive: true }); await writeFile(name, JSON.stringify(value)); };
  const merged = (name: string, opened: number, items: number) => put(join(name, 'open-merge.json'), { schema: 'open-merge@1', plan_run: PLAN, merge_run: 'run_01mergemergemergemerge0', items, opened_at: at(opened) });
  const busy: ToolAnswer = { failed: false, text: '合成', envelope: said(null, { sent: false, missing: { fact: 'bed-a/dev0：设备上还有作业没有结束（合成作业），现在不往它发命令', next_action: '合成：等它结束' } }) };
  const told = async ([on, tool]: readonly ['device' | 'host', typeof main | typeof hostRead], n: number): Promise<string> => {
    const got = await capture(() => tool(['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', `--${on}`, 'dev0', '--line', 'uname -sr', '--out', `host-reads/${n}.txt`], async () => 'synthetic-token-1234', answering(busy)));
    const { read, why } = JSON.parse(got.out) as { read: boolean; why: string };
    assert.equal(read, false, got.errors); assertEnglish(why);
    return why;
  }, tools = [['device', main], ['host', hostRead]] as const;
  await put('pipeline.json', { schema: 'compile-pipeline@1', plan_run: PLAN, plan_dir: 'plan-run', cases: [] });
  await put('plan-run/sources/profile.json', { job_seconds: 7_200 });
  await merged('merge-1', -10, 4);
  for (const [n, tool] of tools.entries()) { const why = await told(tool, n); assert.ok([localMinute(new Date(now - 10 * minute)), '120 minutes'].every((fact) => why.includes(fact)), why); }
  // That batch is back: four cases ran in 20 minutes, and one had no turn. The ten of the next one take 50.
  await put('returns-1/index.json', { schema: 'device-returns@1', format: 3, run: 'run_01mergemergemergemerge0', ran: { from: at(-60), to: at(-40) }, jobs: [{ outcome: 'effective', ended: 'done', rows: [...['a', 'b', 'c', 'd'].map((item) => ({ item, verdict: 'pass', log: `${item}/log.txt` })), { item: 'e', verdict: 'none', not_executed: {} }] }] });
  await merged('merge-1-b2', -10, 10);
  for (const [n, tool] of tools.entries()) { const why = await told(tool, n); assert.ok([localMinute(new Date(now - 10 * minute)), localMinute(new Date(now + 40 * minute))].every((fact) => why.includes(fact)) && !why.includes('120 minutes'), why); }
});

test('a call that the Hub does not answer is a read that brought nothing, with what happened to the call', async (t) => {
  const answers: Record<string, RequestListener> = {
    status: (_request, reply) => { reply.writeHead(503); reply.end('合成'); },
    late: () => {},
    text: (_request, reply) => { reply.end('no json'); },
    error: (_request, reply) => { reply.end(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: '合成原因' } })); },
    empty: (_request, reply) => { reply.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [] } })); },
  };
  let answer = answers.status!;
  const server = createServer((request, reply) => answer(request, reply));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const dir = await mkdtemp(join(tmpdir(), 'device-read-hub-')), hub = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  const ask = async (name: string, at = hub): Promise<string> => {
    const got = await capture(() => main(['--hub', at, '--booking', BOOKING, '--device', 'dev0', '--line', 'show widget name', '--inventory', 'doc:doc:bed-topology', '--out', join(dir, `${name}.txt`), '--wait', '1'], async () => 'synthetic-token-1234', hubTools));
    assert.equal(got.code, 0, got.errors);
    const { read, why: english } = JSON.parse(got.out) as { read: boolean; why: string };
    assert.equal(read, false); assertEnglish(english, name);
    return english.replace('"show widget name" was not read on device dev0: ', '');
  };
  for (const [name, reason] of [['status', /^the Hub answered with the HTTP status 503$/], ['late', /^the Hub did not answer within 1 seconds$/], ['text', /^the answer of the Hub is no JSON$/], ['error', /^the Hub refused the call: "合成原因"$/], ['empty', /^the answer of the Hub has no text$/]] as const) {
    answer = answers[name]!;
    assert.match(await ask(name), reason);
  }
  assert.match(await ask('nobody', 'http://127.0.0.1:1/mcp'), /^the Hub could not be reached \(.+\)$/);
});

test('a booking that is no run number, a line with a control character, or a read without the booking\'s inventory is refused before any call', async () => {
  const seen: Array<{ name: string; args: Record<string, unknown> }> = [];
  for (const [argv, code] of [
    [['--hub', 'https://hub.example.invalid/mcp', '--booking', 'nope', '--device', 'dev0', '--line', 'show widget name', '--inventory', 'doc:doc:bed-topology', '--out', 'x.txt'], 65],
    [['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--device', 'dev0', '--line', 'show widget\tname', '--inventory', 'doc:doc:bed-topology', '--out', 'x.txt'], 65],
    [['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--device', 'dev0', '--line', 'show widget name', '--out', 'x.txt'], 64],
  ] as const) {
    const got = await capture(() => main([...argv], async () => 'synthetic-token-1234', answering({ failed: false, text: '合成', envelope: observation('x') }, seen)));
    assert.equal(got.code, code, argv.join(' ')); assertEnglish(got.errors);
    const people = await capture(() => main([...argv, '--people', 'yes'], async () => 'synthetic-token-1234', answering({ failed: false, text: '合成', envelope: observation('x') }, seen)));
    assert.equal(people.code, code); assert.match(people.errors, /^参数无效：/);
  }
  assert.deepEqual(seen, []);
});
