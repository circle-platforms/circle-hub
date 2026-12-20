import { recordSha256 } from '../functions/recomposition.ts';
import assert from 'node:assert/strict';
import { link, mkdtemp, mkdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { main as openCompile } from './open-compile.ts';
import { makeSkills } from '../testing/tool-skills.ts';
import { draftPlan, draftRun } from '../testing/flow-bench.ts';
import { BED_DOCS, OTHER_BED_DOCS, bookingRow, compileProjection } from '../testing/tool-projection.ts';
import { expandText } from '../functions/length-literals.ts';
import { ATTRIBUTION } from '../functions/generated/vocabulary.ts';
import { plumbGatePayloadError, type PlumbGateErrorCode } from '../functions/plumb-cli.ts';
import { SYSEXITS, type SysExitCode } from '../functions/sysexits.ts';
import { buildCaseIdSet, extractCaseDeviceEvidence, parsePriorPlanSnapshot } from '../functions/rework-history.ts';
import { authoringBrief, policyOf, type BriefKnowledge, type BriefNode } from '../functions/authoring-brief.ts';
import { writeBriefCommands } from './authoring-brief.ts';
import { agentsAtOnce } from '../functions/agents-at-once.ts';
import { JEV_ASK_SPACING_MS, JEV_UNANSWERED_LIMIT, collect, initState, main, next, onlyMissingSession, pruneStrayPlanFiles, recordNote, recordStatus, renew, reopen, resume, retry, rework, setAside, siblingReference, summary, type CaseState, type Gates, type PipelineState, type RunTool, type ToolRun } from './pipeline.ts';

test('a locked session gap must be the only typed problem before the writer retry can stop', () => {
  const missing={document:'profile',pointer:'/execution_contexts',verdict:'inconc',code:'missing_input'};
  const run=(problems:unknown[])=>({code:1,stderr:'',stdout:JSON.stringify({mode:'plan',ok:false,problems})});
  assert.ok(onlyMissingSession(run([missing])));
  assert.ok(!onlyMissingSession(run([])));
  assert.ok(!onlyMissingSession(run([missing,{...missing,verdict:'fail'}])));
  assert.ok(!onlyMissingSession(run([{...missing,pointer:'/steps/0'}])));
  assert.ok(!onlyMissingSession({code:1,stdout:'',stderr:JSON.stringify(missing)}));
  assert.ok(!onlyMissingSession({...run([missing]),code:0}));
});

const ok = (stdout = '{"ok":true}'): ToolRun => ({ code: 0, stdout, stderr: '' });
const bad = (stderr: string): ToolRun => ({ code: 1, stdout: '', stderr });
const gateErr = (code: PlumbGateErrorCode, message: string, exitCode: SysExitCode = code === 'temporarily_unavailable' ? SYSEXITS.EX_UNAVAILABLE : code === 'jev_key_refused' || code === 'jev_key_unusable' || code === 'permission_denied' ? SYSEXITS.EX_NOPERM : SYSEXITS.EX_DATAERR, stdout = ''): ToolRun => plumbGatePayloadError(code, exitCode, message, stdout);
const accepted = (item: string, status = 'satisfied') => ok(`合成答复\n供模型引用\n${JSON.stringify({ call_result: 'ok', acceptance: 'accepted', result: { partitions: { accepted: [{ item, requirements: [{ requirement: 'record', status, claims: status === 'satisfied' ? [] : [{ statement: { text: '合成：缺前置', verdict: 'fail' } }] }] }] } } })}`);

async function world(cases: number) {
  const dir = await mkdtemp(join(tmpdir(), 'pipeline-'));
  process.chdir(dir);
  for (const run of ['recompose-run', 'plan-run']) await mkdir(join(run, 'items'), { recursive: true });
  await mkdir(join('plan-run', 'briefs'), { recursive: true }); await mkdir('records', { recursive: true });
  for (let n = 0; n < cases; n++) {
    const i = String(n).padStart(2, '0'), autoid = `99000000000000${String(1000 + n)}`;
    await writeFile(join('recompose-run', 'items', `${i}.json`), JSON.stringify({ id: `n/r${i}`, fields: { case_id: autoid, node: `n/${i}` } }));
    await writeFile(join('plan-run', 'items', `${i}.json`), JSON.stringify({ id: `doc:${i}`, fields: { autoid, title: `合成用例 ${i}` }, location: { selector: `n/${i}` } }));
  }
  return dir;
}
function tools(script: (tool: string, args: string[], stdin?: string) => ToolRun | undefined | Promise<ToolRun | undefined>) {
  const calls: Array<{ tool: string; args: string[]; stdin?: string }> = [];
  const run: RunTool = async (skill, tool, args, stdin) => {
    calls.push({ tool: `${skill}/${tool}`, args, stdin });
    if (tool === 'task-brief.ts') return ok(`派发提示 ${args[args.indexOf('--role') + 1]} ${args[args.indexOf('--case') + 1]}`);
    if (tool === 'refresh-late.ts') { for (const name of ['00', '01', '02', '03', '04', '05', '06', '07']) await writeFile(join('plan-run', 'briefs', `${name}.md`), '合成简报'); return ok(); }
    return await script(tool, args, stdin) ?? ok();
  };
  return { run, calls };
}
const gates = (run: RunTool): Gates => ({ run, hub: 'http://127.0.0.1:9/mcp', plumb: 'https://127.0.0.1:9', token: 'synthetic-token-1234', plumbKey: 'synthetic-plumb-key', jevKey: 'synthetic-jev-key' });
const OPEN = { recompose_run: 'run_01recomposerecompose00', plan_run: 'run_01planplanplanplanplan00' };

async function runPipe(argv: string[], stdin: string[], run?: RunTool) {
  const out: string[] = [], err: string[] = [], wOut = process.stdout.write, wErr = process.stderr.write;
  process.stdout.write = ((s: string | Uint8Array) => { out.push(String(s)); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((s: string | Uint8Array) => { err.push(String(s)); return true; }) as typeof process.stderr.write;
  try { return { code: await main(argv, async () => stdin, run), out: out.join(''), err: err.join('') }; } finally { process.stdout.write = wOut; process.stderr.write = wErr; }
}

// The cases of this file are written for six subagents at once, said the way Circle is told (decision 265).
process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = '6';

test('decision 265: the number of subagents at once is the one Circle runs, its setting where it is set and its default of six where it is not', async () => {
  assert.equal(agentsAtOnce({ CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS: '9' }), 9);
  assert.equal(agentsAtOnce({ CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS: ' 256 ' }), 256);
  assert.equal(agentsAtOnce({}), 6);
  assert.deepEqual(['0', '257', '6.5', 'six', ''].map((value) => agentsAtOnce({ CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS: value })), [6, 6, 6, 6, 6], 'a setting Circle does not take is not taken here either');
  await world(3);
  const state: PipelineState = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  assert.deepEqual([state.width, state.width_given], [6, undefined]);
  assert.deepEqual([(await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model', 2)).width_given], [2], 'a width init is given stands');
});

test('init queues every case paired by node and starts six recomposers; the seventh waits', async () => {
  await world(8);
  const t = tools(() => undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  assert.equal(state.cases.length, 8);
  assert.deepEqual(state.cases.map((c) => c.recompose.item), ['n/r00', 'n/r01', 'n/r02', 'n/r03', 'n/r04', 'n/r05', 'n/r06', 'n/r07']);
  const { main } = await import('./pipeline.ts');
  const out: string[] = []; const w = process.stdout.write; process.stdout.write = ((s: string) => { out.push(s); return true; }) as typeof process.stdout.write;
  await writeFile('open-compile.json', JSON.stringify(OPEN));
  try { assert.equal(await main(['init', '--recompose-run', 'recompose-run', '--plan-run', 'plan-run', '--open', 'open-compile.json', '--model', 'synthetic-model', '--state', 'pipeline.json'], async () => [], t.run), 0); } finally { process.stdout.write = w; }
  const step = JSON.parse(out.join(''));
  assert.deepEqual(step.actions.map((a: { label: string }) => a.label), ['重组 00', '重组 01', '重组 02', '重组 03', '重组 04', '重组 05']);
  assert.match(step.message, /^待派 6 个子代理，在跑 6 个，排队 2 条，就绪 0 条$/);
  // each task names its case by the mind map's id, and the step says, stage by stage, how many cases will still be handed a task
  assert.deepEqual(step.actions.map((a: { autoid?: string }) => a.autoid), [0, 1, 2, 3, 4, 5].map((n) => `99000000000000100${n}`));
  assert.deepEqual(step.pending, { recompose: 2, write: 8, audit: 8 });
  assert.equal((JSON.parse(readFileSync('pipeline.json', 'utf8')) as PipelineState).open, 'open-compile.json', 'the state keeps the open file the merge takes');
  assert.equal(step.queued, 2);
  const asked = async (): Promise<{ actions: Array<{ label: string; subagent_type: string; description: string }>; queued: number }> => {
    const lines: string[] = []; process.stdout.write = ((s: string) => { lines.push(s); return true; }) as typeof process.stdout.write;
    try { assert.equal(await main(['resume', '--state', 'pipeline.json', '--hub', 'http://127.0.0.1:9/mcp', '--plumb', 'https://127.0.0.1:9'], async () => ['synthetic-token-1234', 'synthetic-plumb-key'], t.run, undefined, () => 1234), 0, lines.join('')); } finally { process.stdout.write = w; }
    return JSON.parse(lines.join(''));
  };
  const first = await asked();
  assert.deepEqual(first.actions.map((a) => [a.label, a.subagent_type, a.description]), [0, 1, 2, 3, 4, 5].map((n) => [`重组 0${n}`, 'case-compile:compile-recomposer', `派发提示 recompose 99000000000000100${n}`]));
  const briefs = t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts').length;
  assert.deepEqual(await asked(), first);
  assert.equal(t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts').length, briefs);
  assert.deepEqual((JSON.parse(readFileSync('pipeline.json', 'utf8')) as PipelineState).cases.map((c) => c.attempts.recompose), [1, 1, 1, 1, 1, 1, 0, 0]);
});

test('resume lists the task of every running case, the one a gate just dispatched among them, and refuses a state that kept no tasks', async () => {
  await world(6);
  const t = tools((tool) => tool === 'submit-records.ts' ? accepted('n/r00') : undefined);
  const state: PipelineState = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const started = await resume(state, gates(t.run));
  assert.deepEqual(started.actions.map((a) => a.label), ['重组 00', '重组 01', '重组 02', '重组 03', '重组 04', '重组 05']);
  await writeFile(join('records', '00.json'), '{}');
  assert.deepEqual((await next(state, '重组 00', gates(t.run))).actions.map((a) => a.label), ['编写 00']);
  const again = await resume(state, gates(t.run));
  assert.deepEqual(again.actions.map((a) => [a.label, a.subagent_type]), [['编写 00', 'case-compile:compile-writer'], ...[1, 2, 3, 4, 5].map((n) => [`重组 0${n}`, 'case-compile:compile-recomposer'])]);
  assert.equal(again.actions[0]!.description, '派发提示 write 990000000000001000');
  assert.equal(again.all_done, false);
  state.cases[2]!.pending = '合成：Hub 暂时收不到';
  const withWaiting = await resume(state, gates(tools(() => bad('暂时不可用：合成')).run));
  assert.ok(!withWaiting.actions.some((a) => a.label === '重组 02'));
  assert.deepEqual(withWaiting.waiting?.map((w) => w.label), ['重组 02']);
  delete state.cases[2]!.pending;
  delete state.cases[1]!.action;
  await assert.rejects(resume(state, gates(t.run)), /这份状态没有记下 重组 01 派出的任务：不能接着派，从 init 重新开始/);
});

test('only an explicitly reassigned writer gets a checked, private copy of new bytes for its own run and attempt', async () => {
  await world(2);
  await draftRun(OPEN.plan_run, 2);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const c = state.cases[0]!, dir = 'cases/17', target = dir + '/plan/00.json';
  c.stage = 'accepted'; c.k = '17'; c.run_index = '01';
  await mkdir(dir + '/plan', { recursive: true });
  await writeFile(target, draftPlan('00'));
  const t = tools(() => undefined), g = { ...gates(t.run), now: () => 1234 };
  const first = await resume(state, g), before = structuredClone(state), calls = t.calls.length;
  assert.deepEqual((await resume(state, g, '17')), first, 'the previous round left this file in place');
  const other = (fields: object) => JSON.stringify({ ...JSON.parse(draftPlan('00')), ...fields });
  for (const invalid of ['{', draftPlan('01'), draftPlan('00', 99999999), other({ run: 'run_other' }), other({ steps: [null] }), other({ handling: 'skipped', reason: '合成' })]) {
    await writeFile(target, invalid);
    assert.equal((await resume(state, g, '17')).drafts, undefined);
  }
  const bytes = draftPlan('00', 61), copy = dir + '/draft-' + createHash('sha256').update(bytes).digest('hex') + '.json';
  await writeFile(target, bytes);
  assert.deepEqual(await resume(state, g), first, 'ordinary resume cannot say which agents are still working');
  const legacy = structuredClone(state); delete legacy.cases[0]!.writer_input;
  const stale = structuredClone(state); stale.cases[0]!.attempts.write++;
  for (const other of [legacy, stale, { ...state, plan_run: 'run_other' }]) assert.equal((await resume(other, g, 'all')).drafts, undefined);
  await draftRun('run_other', 2);
  assert.equal((await resume(state, g, '17')).drafts, undefined);
  await draftRun(OPEN.plan_run, 2);
  assert.deepEqual(readdirSync(dir), ['plan']);
  const kept = await resume(state, g, '17'), info = await stat(copy);
  assert.deepEqual(kept, { ...first, drafts: { '编写 17': copy } });
  assert.equal(info.mode & 0o777, 0o400);
  assert.equal(readFileSync(copy, 'utf8'), bytes);
  assert.deepEqual(await resume(state, g, 'all'), kept);
  assert.equal((await stat(copy)).ino, info.ino);
  assert.deepEqual(readdirSync(dir + '/plan'), ['00.json']);
  assert.ok(!existsSync(dir + '/ready'));
  assert.deepEqual(state, before);
  assert.equal(t.calls.length, calls);
  await writeFile('pipeline.json', JSON.stringify(state));
  const args = ['resume', '--state', 'pipeline.json', '--hub', g.hub, '--plumb', g.plumb, '--case'];
  for (const values of [[], [''], ['01'], ['19'], ['17,17'], ['17,'], ['17', '--case', '17']]) {
    const rejected = await runPipe([...args, ...values], [g.token, g.plumbKey], t.run);
    assert.notEqual(rejected.code, 0, JSON.stringify(values));
    assert.match(rejected.err, /--case/);
  }
});

test('a writer cannot archive through a linked target or overwrite a preexisting digest path', async () => {
  const root = await world(1);
  await draftRun(OPEN.plan_run);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const g = gates(tools(() => undefined).run), dir = 'cases/00', target = dir + '/plan/00.json';
  state.cases[0]!.stage = 'accepted';
  await resume(state, g);
  const bytes = draftPlan('00'), copy = dir + '/draft-' + createHash('sha256').update(bytes).digest('hex') + '.json';
  await mkdir(dir + '/plan', { recursive: true });
  await writeFile('unrelated.json', bytes, { mode: 0o600 });
  for (const make of [link, symlink]) {
    await make(join(root, 'unrelated.json'), target);
    await assert.rejects(resume(state, g, '00'));
    assert.ok(!existsSync(copy));
    await rm(target);
  }
  await writeFile(target, bytes);
  await rename(dir + '/plan', 'other-case');
  await symlink(join(root, 'other-case'), dir + '/plan');
  await assert.rejects(resume(state, g, '00'));
  await rm(dir + '/plan');
  await rename('other-case', dir + '/plan');
  for (const make of [link, symlink]) {
    await make(join(root, 'unrelated.json'), copy);
    await assert.rejects(resume(state, g, '00'));
    await rm(copy);
  }
  await writeFile(copy, 'untouched', { mode: 0o600 });
  await assert.rejects(resume(state, g, '00'), { code: 'EEXIST' });
  assert.equal(readFileSync(copy, 'utf8'), 'untouched');
  assert.equal(readFileSync(target, 'utf8'), bytes);
  const unsafe = structuredClone(state);
  unsafe.cases[0]!.stage = 'accepted';
  unsafe.cases[0]!.run_index = '00';
  unsafe.cases[0]!.plan.index = '../00';
  // The case whose writer task cannot be made stops with the reason, and the pipeline goes on with the others.
  await resume(unsafe, g);
  assert.equal(unsafe.cases[0]!.stage, 'stopped');
  assert.match(unsafe.cases[0]!.stopped!, /编写任务没有生成：.*编写目标/);
});

test('init pairs the cases of a compile run that binds its recomposition after the start, in the shape the Hub exports them', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pipeline-late-'));
  process.chdir(dir);
  for (const run of ['recompose-run', 'plan-run']) await mkdir(join(run, 'items'), { recursive: true });
  const map = 'src:' + 'a'.repeat(64);
  for (let n = 0; n < 3; n++) {
    const i = String(n).padStart(2, '0'), node = `n/${'c'.repeat(10)}${i}`, autoid = `99000000000000${String(2000 + n)}`;
    await writeFile(join('recompose-run', 'items', `${i}.json`), JSON.stringify({ id: node, location: `${map}/kityminder@1/${node}`, fields: { case_id: autoid, node, title: `合成用例 ${i}` } }));
    await writeFile(join('plan-run', 'items', `${i}.json`), JSON.stringify({ id: `900001:${node.slice(2)}`, label: `合成用例 ${i}`, location: `${map}/kityminder@1/${node}`, fields: { autoid, title: `合成用例 ${i}`, recomposition_late: { node, run: OPEN.recompose_run, slot: 'recomposition_result', source: map } } }));
  }
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  assert.deepEqual(state.cases.map((c) => [c.plan.item, c.recompose.item]), [0, 1, 2].map((n) => [`900001:${'c'.repeat(10)}0${n}`, `n/${'c'.repeat(10)}0${n}`]));
  await writeFile(join('plan-run', 'items', '01.json'), JSON.stringify({ id: '900001:x', location: `${map}/kityminder@1/n/${'c'.repeat(10)}01`, fields: { autoid: '99000000000000' + '2001' } }));
  assert.equal((await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model')).cases[1]!.recompose.item, `n/${'c'.repeat(10)}01`);
});

test('a recomposed case is checked before it is submitted, alone, with the token on standard input only', async () => {
  await world(6);
  const t = tools((tool) => tool === 'submit-records.ts' ? accepted('n/r00') : undefined);
  const state: PipelineState = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  for (const c of state.cases) { c.stage = 'recomposing'; c.attempts.recompose = 1; }
  await writeFile(join('records', '00.json'), '{}');
  await next(state, '重组 00', gates(t.run));
  const submit = t.calls.find((c) => c.tool === 'recompose/submit-records.ts')!;
  assert.deepEqual(submit.args.slice(-2), ['--partial', 'yes']);
  assert.equal(submit.stdin, 'synthetic-token-1234\n', 'the token goes on standard input only');
  assert.ok(t.calls.findIndex((c) => c.tool === 'recompose/check-record.ts') < t.calls.findIndex((c) => c.tool === 'recompose/submit-records.ts'), 'checked before it is submitted');
});

// The brief of case 00 and the file of the commands it cites come from the writer's own functions, over a small command tree.
const READ_POLICY = { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [], inverse_alternatives: [] };
async function writeReadBrief(): Promise<void> {
  const root = 'a'.repeat(64);
  const node = (path: string, children: string[], statements: string[]): [string, BriefNode] => [path, { path, children: children.map((name) => ({ name, path: `${path}/${name}` })), entries: statements.map((statement) => ({ kind: 'definition', statement, reference: `tree:${root}${path}@${'b'.repeat(64)}` })) }];
  const knowledge: BriefKnowledge = { root, lines: new Map(), nodes: new Map([
    node('/commands', ['widget', 'show'], []),
    node('/commands/widget', ['name', 'size'], []),
    node('/commands/widget/name', [], ['widget name <name:string>']),
    node('/commands/widget/size', [], ['widget size <n:int>']),
    node('/commands/show', ['widget'], []),
    node('/commands/show/widget', ['name', 'size'], []),
    node('/commands/show/widget/name', [], ['show widget name']),
    node('/commands/show/widget/size', [], ['show widget size [<unit:string>]']),
  ]) };
  const item = { id: 'doc:00', fields: { title: '合成用例 0', recomposition: { receipt: `rec:${'7'.repeat(64)}`, record: { schema: 'recompose-record@2', test_case_identifier: { id: 'case-0' }, traceability: { source_atoms: [] }, preconditions: [], test_inputs: { actions: [{ atom_id: 'a1', adaptation: { commands: ['widget name "x"', 'widget size 3'], equivalence_refs: [] } }] }, open_issues: [] } } } };
  const brief = authoringBrief(item, '00', knowledge, policyOf(READ_POLICY))!;
  await writeFile(join('plan-run', 'briefs', '00.md'), brief.text);
  await writeBriefCommands('plan-run', '00', brief.words);
}
async function readWorld(onStart: (line: string, out: string) => void) {
  await world(6);
  await mkdir(join('plan-run', 'sources'), { recursive: true });
  await writeFile(join('plan-run', 'sources', 'profile.json'), JSON.stringify({ bed: 'bed-a', seats: [{ object: 'DEV_0', device: 'dev0', ordinal: 0 }] }));
  await writeFile(join('plan-run', 'run.json'), JSON.stringify({ run: OPEN.plan_run, command_policy: READ_POLICY }));
  const t = tools((tool) => (tool === 'submit-records.ts' ? accepted('n/r00') : undefined));
  const run: RunTool = async (skill, tool, args, stdin) => { const got = await t.run(skill, tool, args, stdin); if (tool === 'refresh-late.ts') await writeReadBrief(); return got; };
  const started: Array<{ tool: string; args: string[]; stdin?: string }> = [];
  const start = (skill: string, tool: string, args: string[], stdin?: string) => { started.push({ tool: `${skill}/${tool}`, args, stdin }); onStart(args[args.indexOf('--line') + 1]!, args[args.indexOf('--out') + 1]!); };
  const state: PipelineState = await initState('recompose-run', 'plan-run', { ...OPEN, booking: 'run_01bookingbookingbooking0', inventory: 'doc:doc:selected-inventory' }, 'synthetic-model');
  for (const c of state.cases.slice(0, 6)) { c.stage = 'recomposing'; c.attempts.recompose = 1; }
  await writeFile(join('records', '00.json'), '{}');
  const noteOf = () => { const task = t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts').at(-1)!; return task.args.includes('--note') ? task.args[task.args.indexOf('--note') + 1]! : null; };
  const again = async (g: Parameters<typeof retry>[3]) => { state.cases[0]!.stage = 'stopped'; state.cases[0]!.stopped = '脚本编写 5 次仍未通过：合成'; delete state.cases[0]!.retried; await retry(state, '00', '模型决定：合成', g); return noteOf(); };
  return { state, run, calls: t.calls, started, start, noteOf, again };
}
test('before a case is written the booked device is asked, without waiting, for each read-only command of its brief that needs no parameter, and the task says where the outputs are', async () => {
  const w = await readWorld((line, out) => { if (line === 'show widget name') writeFileSync(out, '# 合成\n# 合成\nwidget-a 1\nwidget-b 2\n'); });
  assert.deepEqual({ ...w.state.device_reads }, { booking: 'run_01bookingbookingbooking0', inventory: 'doc:doc:selected-inventory', device: 'dev0', bed: 'bed-a', lines: {}, asked: {} });
  const step = await next(w.state, '重组 00', { ...gates(w.run), start: w.start });
  assert.deepEqual(step.actions.map((a) => a.label), ['编写 00']);
  assert.equal(w.calls.some((c) => c.tool === 'case-compile/device-read.ts'), false, 'no read is waited for: the dispatch is not held');
  assert.deepEqual(w.started.map((s) => [s.tool, s.args, s.stdin]), ['show widget name', 'show widget size'].map((line) => ['case-compile/device-read.ts', ['--hub', 'http://127.0.0.1:9/mcp', '--booking', 'run_01bookingbookingbooking0', '--inventory', 'doc:doc:selected-inventory', '--device', 'dev0', '--line', line, '--out', join('device-reads', line.replaceAll(' ', '-') + '.txt'), '--bed', 'bed-a'], 'synthetic-token-1234\n']), 'the command with only optional parameters is asked for as its words alone; the token goes on standard input');
  const first = w.noteOf()!;
  for (const fact of ['dev0', 'show widget name', 'show widget size', 'device-reads/show-widget-name.txt', 'device-reads/show-widget-size.txt']) assert.ok(first.includes(fact), fact);
  await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
  const later = await w.again({ ...gates(w.run), start: w.start });
  assert.equal(w.started.length, 2, 'each line is asked for once a compile');
  assert.match(later!, /show-widget-name\.txt[^,;.]*\b2\b/, 'the size of the output that has been read is said beside its file');
  assert.ok(later!.includes('show-widget-size.txt'), 'the line still waited for is still named');
  w.state.device_reads!.asked['show widget size'] = Date.now() - 200_000;
  const last = await w.again({ run: w.run });
  assert.match(last!, /show-widget-name\.txt[^,;.]*\b2\b/);
  assert.doesNotMatch(last!, /show widget size/);
});
test('a test bed that offers no read is not asked again once three lines had their time with no output, and a start that breaks never stops the dispatch', async () => {
  const w = await readWorld(() => { throw new Error('synthetic: the read could not be started'); });
  const step = await next(w.state, '重组 00', { ...gates(w.run), start: w.start });
  assert.deepEqual(step.actions.map((a) => a.label), ['编写 00'], 'the writer is dispatched all the same');
  assert.equal(w.noteOf(), null, 'nothing is said of reads that could not be started');
  const old = Date.now() - 200_000;
  w.state.device_reads = { ...w.state.device_reads!, lines: { 'show a': join('device-reads', 'show-a.txt'), 'show b': join('device-reads', 'show-b.txt'), 'show c': join('device-reads', 'show-c.txt') }, asked: { 'show a': old, 'show b': old, 'show c': old } };
  const quiet: string[] = [];
  await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
  const note = await w.again({ ...gates(w.run), start: (_skill, _tool, args) => { quiet.push(args.join(' ')); } });
  assert.deepEqual(quiet, [], 'three lines had their time and none was read: the bed offers no read');
  for (const line of ['show a', 'show b', 'show c']) assert.ok(!(note ?? '').includes(line), `${line} is not named: the bed offers no read`);
});

test('a case is told of the ready plans that use the commands its brief cites, the ones that passed on the device first', async () => {
  await world(4);
  await writeReadBrief();
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const plan = (...lines: string[]) => JSON.stringify({ slots: { plan: [{ data: { blocks: [], steps: lines.map((line) => ({ object: 'dut0', method: 'cmd_config', args: [line] })) } }] } });
  for (const [k, device, lines] of [['01', false, ['widget name "q"', 'widget size 4']], ['02', true, ['widget name "r"', 'widget size 5', 'widget on']], ['03', true, ['widget on', 'widget off']]] as const) {
    await mkdir(join('cases', k, 'plan'), { recursive: true }); await writeFile(join('cases', k, 'plan', `${k}.json`), plan(...lines));
    const sibling = state.cases.find((c) => c.k === k)!; sibling.stage = 'ready'; sibling.device_passed = device;
  }
  const note = (await siblingReference(state, state.cases[0]!))!;
  const [one, two, three] = ['01', '02', '03'].map((k) => note.indexOf(join('cases', k, 'plan', `${k}.json`)));
  assert.ok(two >= 0 && two < one, 'both plans that share two commands are named, the one that passed on the device first');
  assert.equal(three, -1, 'a plan that shares no command is not named');
});

test('a record the Hub refuses goes back to a recomposer with the Hub words, and stops at the attempt limit (five unless said otherwise)', async () => {
  await world(1);
  const t = tools((tool) => tool === 'submit-records.ts' ? accepted('n/r00', 'refuted') : undefined);
  assert.equal((await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model')).max_attempts, 5);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model', 6, 3);
  state.cases[0]!.stage = 'recomposing'; state.cases[0]!.attempts.recompose = 1;
  await writeFile(join('records', '00.json'), '{}');
  const first = await next(state, '重组 00', gates(t.run));
  assert.equal(first.actions[0]!.label, '重组 00');
  const note = t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts').at(-1)!.args;
  assert.match(note[note.indexOf('--note') + 1]!, /Hub check failed: 这一条在分区 accepted，record 要求为 refuted：合成：缺前置/);
  await next(state, '重组 00', gates(t.run));
  const last = await next(state, '重组 00', gates(t.run));
  assert.equal(last.actions.length, 0);
  assert.match(last.stopped[0]!.reason, /^用例重组 3 次仍未通过：Hub 检查这一条没有通过：/);
  assert.equal(last.all_done, true);
});

test('a written case is ready once check-plan, command check, and fidelity audit pass without re-running check-plan after fidelity-apply', async () => {
  await world(1);
  let checks = 0;
  const t = tools((tool) => tool === 'check-plan.ts' ? (++checks === 1 ? bad('计划自检：合成问题') : ok()) : undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const c = state.cases[0]!; c.stage = 'writing'; c.attempts.write = 1;
  await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
  const retry = await next(state, '编写 00', gates(t.run));
  assert.equal(retry.actions[0]!.label, '编写 00', 'a failed plan check goes back to the writer');
  const done = await next(state, '编写 00', gates(t.run));
  assert.deepEqual(t.calls.slice(-4).map((x) => x.tool), ['case-compile/check-plan.ts', 'case-compile/cmd-verify-plumb.ts', 'case-compile/fidelity-plumb.ts', 'case-compile/fidelity-apply.ts']);
  assert.equal(t.calls.find((x) => x.tool === 'case-compile/cmd-verify-plumb.ts')!.stdin, 'synthetic-plumb-key\n');
  assert.deepEqual(done.ready, ['00']); assert.equal(done.all_done, true);
  await collect(state, 'plans');
});

test('a Hub answer longer than submit-records prints is read from the file it names (round 39: every answer was over 100 000 characters)', async () => {
  await world(2);
  const whole = accepted('n/r00').stdout;
  await writeFile(join('records', 'answer-1-1.txt'), whole);
  const t = tools((tool) => tool === 'submit-records.ts' ? ok(`2 条重组后的用例已交给 Hub 核对\n${whole.slice(0, 40)}\nHub 答复共 ${whole.length} 字符，全文在 records/answer-1-1.txt，请分段读完\n`) : undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  state.cases[0]!.stage = 'recomposing'; state.cases[0]!.attempts.recompose = 1;
  await writeFile(join('records', '00.json'), '{}');
  const step = await next(state, '重组 00', gates(t.run));
  assert.deepEqual(step.actions.map((a) => a.label), ['重组 01', '编写 00']);
  assert.equal(state.cases[0]!.attempts.recompose, 1, 'no second recomposer for a record the Hub accepted');
});

test('a local record check that only cannot read a reference still sends the record to the Hub; a refutation goes back to the recomposer', async () => {
  await world(1);
  const verdict = (v: string) => ({ code: 1, stdout: '参数无效：文件 records/00.json 未通过重组记录自检\n' + JSON.stringify({ ok: false, problems: [{ code: 'missing_input', verdict: v, message: '合成：本轮读不到的引用' }] }), stderr: '' });
  let local = verdict('inconc');
  const t = tools((tool) => tool === 'check-record.ts' ? local : tool === 'submit-records.ts' ? accepted('n/r00') : undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  state.cases[0]!.stage = 'recomposing'; state.cases[0]!.attempts.recompose = 1;
  await writeFile(join('records', '00.json'), '{}');
  assert.deepEqual((await next(state, '重组 00', gates(t.run))).actions.map((a) => a.label), ['编写 00'], 'the Hub settles what only it can read');
  await world(1);
  local = verdict('fail');
  const refused = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  refused.cases[0]!.stage = 'recomposing'; refused.cases[0]!.attempts.recompose = 1;
  await writeFile(join('records', '00.json'), '{}');
  const before = t.calls.filter((c) => c.tool === 'recompose/submit-records.ts').length;
  assert.deepEqual((await next(refused, '重组 00', gates(t.run))).actions.map((a) => a.label), ['重组 00']);
  assert.equal(t.calls.filter((c) => c.tool === 'recompose/submit-records.ts').length, before, 'a refuted record is not submitted');
});

test('a case stopped at the recompose gate goes to a writer once the latest Hub answer holds its record satisfied', async () => {
  await world(2);
  const t = tools((tool) => tool === 'submit-records.ts' ? accepted('n/r01') : undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const [stopped, other] = [state.cases[0]!, state.cases[1]!];
  stopped.stage = 'stopped'; stopped.attempts.recompose = 3; stopped.stopped = '用例重组 3 次仍未通过：Hub 核对这一条没有通过：Hub 的答复里没有机器可读部分';
  other.stage = 'recomposing'; other.attempts.recompose = 1;
  await writeFile(join('records', '00.json'), '{}'); await writeFile(join('records', '01.json'), '{}');
  await writeFile(join('records', 'answer-5-1.txt'), accepted('n/r00').stdout);
  const step = await next(state, '重组 01', gates(t.run));
  assert.deepEqual(step.actions.map((a) => a.label).sort(), ['编写 00', '编写 01']);
  assert.equal(stopped.stage, 'writing'); assert.equal(stopped.stopped, undefined);
});

test('a malformed record of a case that has not passed its gate never goes along with another case\'s submission', async () => {
  await world(3);
  let seen: string[] = [];
  const t = tools((tool, args) => {
    if (tool !== 'submit-records.ts') return undefined;
    const dir = args[args.indexOf('--records') + 1]!;
    seen = readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
    return accepted('n/r02');
  });
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  state.cases[0]!.stage = 'writing'; state.cases[0]!.attempts = { recompose: 1, write: 1 };
  state.cases[1]!.stage = 'recomposing'; state.cases[1]!.attempts.recompose = 1;
  state.cases[2]!.stage = 'recomposing'; state.cases[2]!.attempts.recompose = 1;
  for (const i of ['00', '01', '02']) await writeFile(join('records', `${i}.json`), i === '01' ? '{"slots":{"wrapped":true}}' : '{}');
  await next(state, '重组 02', gates(t.run));
  assert.deepEqual(seen, ['00.json', '02.json'], 'the accepted record and the one at the gate, not the record still being written');
  assert.equal(state.cases[2]!.record_accepted, true);
});

test('when submit-records does not get the record to the Hub its own words go to the next recomposer', async () => {
  await world(1);
  const t = tools((tool) => tool === 'submit-records.ts' ? bad('参数无效：--records 目录下的 07.json 必须使用精简格式') : undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  state.cases[0]!.stage = 'recomposing'; state.cases[0]!.attempts.recompose = 1;
  await writeFile(join('records', '00.json'), '{}');
  await next(state, '重组 00', gates(t.run));
  const note = t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts').at(-1)!.args;
  assert.match(note[note.indexOf('--note') + 1]!, /submit-records did not submit: 参数无效：--records 目录下的 07\.json/);
});

test('when the Hub is down at the hand-in of a recomposition record the case waits, costs no attempt, and goes on when the Hub answers again', async () => {
  await world(1);
  // submit-records reports every failure with exit 1: an outage shows only in the category word the formatter writes first.
  let down = true;
  const t = tools((tool) => tool === 'submit-records.ts' ? (down ? bad('暂时不可用：Hub 暂时不可用（HTTP 503）。稍后重试同一请求。') : accepted('n/r00')) : undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const c = state.cases[0]!;
  c.stage = 'recomposing'; c.attempts.recompose = 1;
  await writeFile(join('records', '00.json'), '{}');
  const waiting = await next(state, '重组 00', gates(t.run));
  assert.deepEqual([waiting.actions.length, waiting.waiting?.map((w) => w.label), c.attempts.recompose, c.stage], [0, ['重组 00'], 1, 'recomposing']);
  down = false;
  const back = await resume(state, gates(t.run));
  assert.deepEqual([back.actions.map((a) => a.label), c.attempts.recompose, c.pending], [['编写 00'], 1, undefined]);
});

test('retry starts a stopped case again with the user\'s decision in every later task, and refuses a case that is not stopped', async () => {
  await world(2);
  const t = tools(() => undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const [atRecompose, atWrite] = [state.cases[0]!, state.cases[1]!];
  atRecompose.stage = 'stopped'; atRecompose.attempts = { recompose: 3, write: 0 }; atRecompose.stopped = '用例重组 3 次仍未通过：合成冲突';
  atWrite.stage = 'stopped'; atWrite.attempts = { recompose: 1, write: 3 }; atWrite.record_accepted = true; atWrite.stopped = '脚本编写 3 次仍未通过：合成原因';
  const step = await retry(state, '00', '按手册改写：去掉冒号', { run: t.run });
  assert.deepEqual(step.actions.map((a) => a.label), ['重组 00']);
  assert.deepEqual(atRecompose.attempts, { recompose: 1, write: 0 });
  const note = t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts').at(-1)!.args;
  assert.equal(note[note.indexOf('--note') + 1], 'Rework basis: 按手册改写：去掉冒号; Prior stop note: 用例重组 3 次仍未通过：合成冲突', 'the first subagent after a retry is told the decision and why the case stopped');
  assert.equal(atRecompose.carry, undefined, 'told once');
  await writeFile(join('plan-run', 'briefs', '01.md'), '合成简报');
  assert.deepEqual((await retry(state, atWrite.autoid, '模型决定：保留原句', { run: t.run })).actions.map((a) => a.label), ['编写 01'], 'a case stopped at writing goes back to a writer');
  const own = t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts').at(-1)!.args;
  assert.equal(own[own.indexOf('--note') + 1], '模型决定：保留原句; Prior stop note: 脚本编写 3 次仍未通过：合成原因', 'a decision the lead made by rule is not called the user\'s');
  await assert.rejects(retry(state, '00', '再来', { run: t.run }), /子代理还在做；只有停下的和已就绪的条目能 retry/);
  atWrite.stage = 'ready'; atWrite.ready_sha256 = 'a'.repeat(64); atWrite.attempts.write = 2;
  const back = await retry(state, '01', 'Hub 的原话：合成：命令不在锁定命令树里', { run: t.run });
  assert.deepEqual([back.actions.map((a) => a.label), atWrite.stage, atWrite.attempts.write, atWrite.ready_sha256], [['编写 01'], 'writing', 1, undefined]);
  const sentBack = t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts').at(-1)!.args;
  assert.equal(sentBack[sentBack.indexOf('--note') + 1], 'Rework basis: Hub 的原话：合成：命令不在锁定命令树里');
});

test('a case Plumb cannot judge goes to a blind fidelity review and is ready once its verdict is merged', async () => {
  await world(1);
  const t = tools((tool) => {
    if (tool === 'fidelity-plumb.ts') { return bad('参数无效：1 条自动化用例的保真核对题面超过 Plumb 的 2400 token 上限'); }
    return undefined;
  });
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const c = state.cases[0]!; c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true;
  await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
  await mkdir(join('cases', '00', 'audit'), { recursive: true }); await writeFile(join('cases', '00', 'audit', '00.abcd1234.brief.json'), '{}');
  const step = await next(state, '编写 00', gates(t.run));
  assert.deepEqual(step.actions.map((a) => [a.label, a.subagent_type]), [['审计 00', 'case-fidelity:fidelity-auditor']]);
  assert.deepEqual(step.running, ['审计 00']);
  const made = t.calls.filter((x) => x.tool === 'case-compile/task-brief.ts').at(-1)!.args;
  assert.deepEqual([made[made.indexOf('--role') + 1], made[made.indexOf('--out') + 1]], ['fidelity', join('cases', '00', 'audit', '00.abcd1234.verdict.json')]);
  await writeFile(join('cases', '00', 'audit', '00.abcd1234.verdict.json'), '{}');
  const done = await next(state, '审计 00', gates(t.run));
  assert.deepEqual(done.ready, ['00']);
  assert.deepEqual(t.calls.slice(-1).map((x) => x.tool), ['case-compile/fidelity-apply.ts']);
});

test('a plan no fidelity brief can be made of goes back to a writer with the tool\'s words; another failure of the audit tool stops the case', async () => {
  await world(2);
  const said = '参数无效：author_step_refs 要写本条作者步骤的编号（重组记录里作者步骤的 id），这些不是：00.json（doc:00）：/steps/1/author_step_refs/1 写的是 "a5"；本条作者步骤编号：a2、a3';
  const t = tools((tool, args) => (tool === 'fidelity-plumb.ts' ? (args.join(' ').includes(join('cases', '00')) ? gateErr('invalid_parameters', said) : gateErr('not_found', '不存在：合成的运行目录读不到')) : undefined));
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  for (const c of state.cases) { c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true; await mkdir(join('cases', c.k, 'plan'), { recursive: true }); await writeFile(join('cases', c.k, 'plan', `${c.k}.json`), '{}'); }
  const step = await next(state, '编写 00', gates(t.run));
  assert.deepEqual([step.actions.map((a) => a.label), state.cases[0]!.stage, state.cases[0]!.attempts.write, step.stopped.length], [['编写 00'], 'writing', 2, 0]);
  const again = t.calls.filter((x) => x.tool === 'case-compile/task-brief.ts').at(-1)!.args;
  assert.ok(again[again.indexOf('--note') + 1]!.startsWith(`Previous attempt failed: Scenario fidelity audit failed: ${said}`), again[again.indexOf('--note') + 1]);
  await next(state, '编写 01', gates(t.run));
  assert.equal(state.cases[1]!.stage, 'stopped');
  assert.match(state.cases[1]!.stopped!, /^场景保真审计没有做完（Plumb）：不存在：合成的运行目录读不到/);
});

test('retry of a case stopped at the fidelity audit merges the verdict written since and does not write the plan again', async () => {
  await world(1);
  const t = tools(() => undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const c = state.cases[0]!; c.stage = 'stopped'; c.attempts = { recompose: 3, write: 2 }; c.record_accepted = true; c.stopped = '场景保真审计没有做完（Plumb）：合成超限';
  await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
  await mkdir(join('cases', '00', 'audit'), { recursive: true });
  await writeFile(join('cases', '00', 'audit', '00.abcd1234.brief.json'), '{}'); await writeFile(join('cases', '00', 'audit', '00.abcd1234.verdict.json'), '{}');
  const step = await retry(state, '00', '盲审已做完，并入', { run: t.run });
  assert.deepEqual([step.actions.length, step.ready], [0, ['00']]);
  assert.equal(t.calls.filter((x) => x.tool === 'case-compile/task-brief.ts').length, 0, 'no writer and no auditor');
});

test('a completed writer that wrote no plan is replaced with the missing path in its task', async () => {
  await world(1);
  const t = tools(() => undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const c = state.cases[0]!; c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true;
  const ended = await next(state, '编写 00', gates(t.run));
  assert.deepEqual([ended.actions.map((a) => a.label), c.attempts.write], [['编写 00'], 2]);
  const note = t.calls.filter((x) => x.tool === 'case-compile/task-brief.ts').at(-1)!.args;
  assert.match(note[note.indexOf('--note') + 1]!, /Did not write cases[\\/]00[\\/]plan[\\/]00\.json/);
});

test('a gate Plumb cannot serve wakes the backend, runs once more, and then waits without an attempt until a later next finds Plumb back', async () => {
  await world(2);
  let down = true;
  const t = tools((tool) => tool === 'cmd-verify-plumb.ts' && down ? gateErr('temporarily_unavailable', '暂时不可用：Plumb 网关拒绝（503 backend_down）') : undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  for (const [i, c] of state.cases.entries()) { c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true; await mkdir(join('cases', c.k, 'plan'), { recursive: true }); await writeFile(join('cases', c.k, 'plan', `0${i}.json`), '{}'); }
  const first = await next(state, '编写 00', gates(t.run));
  assert.deepEqual(t.calls.map((x) => x.tool.split('/')[1]), ['check-plan.ts', 'cmd-verify-plumb.ts', 'plumb.ts', 'cmd-verify-plumb.ts']);
  assert.deepEqual(t.calls[2]!.args.slice(0, 2), ['wake', '--wait']);
  assert.deepEqual([first.waiting?.map((w) => w.label), state.cases[0]!.attempts.write, state.cases[0]!.stage, first.all_done], [['编写 00'], 1, 'writing', false]);
  down = false;
  const second = await next(state, '编写 01', gates(t.run));
  assert.deepEqual(second.ready.sort(), ['00', '01'], 'the waiting gate of case 00 ran again with the gate of case 01');
  assert.equal(second.waiting, undefined);
});

test('a record the Hub accepted is submitted from then on as the bytes the Hub judged, whatever a late recomposer writes over it', async () => {
  await world(2);
  const sent: Record<string, string>[] = [];
  const t = tools((tool, args) => {
    if (tool !== 'submit-records.ts') return undefined;
    const dir = args[args.indexOf('--records') + 1]!;
    sent.push(Object.fromEntries(readdirSync(dir).filter((n) => n.endsWith('.json')).map((n) => [n, readFileSync(join(dir, n), 'utf8')])));
    return ok(JSON.stringify({ call_result: 'ok', acceptance: 'accepted', result: { partitions: { accepted: ['n/r00', 'n/r01'].map((item) => ({ item, requirements: [{ requirement: 'record', status: 'satisfied', claims: [] }] })) } } }).replace(/^/, '合成答复\n供模型引用\n'));
  });
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  for (const c of state.cases) { c.stage = 'recomposing'; c.attempts.recompose = 1; }
  await writeFile(join('records', '00.json'), '{"v":"judged"}'); await writeFile(join('records', '01.json'), '{"v":"one"}');
  await next(state, '重组 00', gates(t.run));
  assert.equal(readFileSync(join('records-accepted', '00.json'), 'utf8'), '{"v":"judged"}');
  await writeFile(join('records', '00.json'), '{"v":"written over by a late recomposer"}');
  await next(state, '重组 01', gates(t.run));
  assert.deepEqual(sent[1], { '00.json': '{"v":"judged"}', '01.json': '{"v":"one"}' });
});

test('a plan whose audit holds a step changed goes back to its writer here, and a ready plan is delivered as it was when it became ready', async () => {
  await world(1);
  let changed = true;
  const t = tools((tool) => tool === 'fidelity-apply.ts' ? ok(JSON.stringify(changed ? { ready: false, merged: [{ file: '00.json', preserved: 3, changed: 1, unrealized: 0 }], attention: [{ file: '00.json', state: '未确认', message: '审计判作者步骤 a2 的场景被改了：合成理由' }], skipped: [], rows: [{ file: '00.json', n: 'a2', verdict: 'changed', step_indices: [1], rationale: '合成理由' }] } : { ready: true, merged: [{ file: '00.json', preserved: 4, changed: 0, unrealized: 0 }], attention: [], skipped: [] })) : undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const c = state.cases[0]!; c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true;
  await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{"plan":"first"}');
  await mkdir(join('cases', '00', 'audit'), { recursive: true }); await writeFile(join('cases', '00', 'audit', '00.aaaa1111.brief.json'), '{}'); await writeFile(join('cases', '00', 'audit', '00.aaaa1111.verdict.json'), '{}');
  const back = await next(state, '编写 00', gates(t.run));
  assert.deepEqual([back.actions.map((a) => a.label), back.ready, c.attempts.write], [['编写 00'], [], 2]);
  const note = t.calls.filter((x) => x.tool === 'case-compile/task-brief.ts').at(-1)!.args;
  assert.match(note[note.indexOf('--note') + 1]!, /Previous attempt failed: Scenario fidelity audit failed: Step a2 marked changed by fidelity auditor/);
  assert.equal(existsSync(join('cases', '00', 'audit')), false, 'the audit files of the plan before are put away with it');
  changed = false;
  await writeFile(join('cases', '00', 'plan', '00.json'), '{"plan":"second"}');
  const done = await next(state, '编写 00', gates(t.run));
  assert.deepEqual(done.ready, ['00']);
  await writeFile(join('cases', '00', 'plan', '00.json'), '{"plan":"written over after it was ready"}');
  await collect(state, 'plans-late');
  assert.equal(readFileSync(join('plans-late', '00.json'), 'utf8'), '{"plan":"second"}');
});

test('a judgment Plumb holds for review goes to the blind auditor once; one Plumb rejects, or the blind auditor holds changed, goes back to the writer', async () => {
  await world(1);
  const plumbVerdict = (action: string) => JSON.stringify({ steps: [{ n: 'a2', verdict: 'changed', step_indices: [1], rationale: '合成：Plumb 判改变', model_judgment: { choice: '改变', confidence: 0.91, gate: { action } } }, { n: 'a3', verdict: 'preserved', step_indices: [2], rationale: '合成' }] });
  let ready = false;
  const t = tools((tool) => tool === 'fidelity-apply.ts' ? ok(JSON.stringify(ready ? { ready: true, merged: [], attention: [], skipped: [] } : { ready: false, merged: [], attention: [{ file: '00.json', state: '未确认', message: '审计判作者步骤 a2 的场景被改了：合成理由' }], skipped: [] })) : undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const c = state.cases[0]!; c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true;
  const audit = join('cases', '00', 'audit');
  await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
  await mkdir(audit, { recursive: true }); await writeFile(join(audit, '00.aaaa1111.brief.json'), '{}'); await writeFile(join(audit, '00.aaaa1111.verdict.json'), plumbVerdict('review'));
  const second = await next(state, '编写 00', gates(t.run));
  assert.deepEqual([second.actions.map((a) => [a.label, a.subagent_type]), c.attempts.write], [[['审计 00', 'case-fidelity:fidelity-auditor']], 1], 'a second opinion, not another writer');
  assert.deepEqual(readdirSync(audit).sort(), ['00.aaaa1111.brief.json', '00.aaaa1111.plumb-review.json'], 'the Plumb judgment is kept beside the brief');
  assert.match(c.review![0]!, /^场景保真：第 1 版计划里有 Plumb 拿不准、标为“待人工复核”的步骤；本次无人值守，改由独立盲审给出结论（Plumb 的原判断保存在 cases[\\/]00[\\/]audit[\\/][^）]+\.plumb-review\.json）$/);
  await writeFile(join(audit, '00.aaaa1111.verdict.json'), JSON.stringify({ steps: [{ n: 'a2', verdict: 'changed', step_indices: [1], rationale: '合成：盲审也判改变' }] }));
  const back = await next(state, '审计 00', gates(t.run));
  assert.deepEqual([back.actions.map((a) => a.label), c.attempts.write], [['编写 00'], 2]);
  await mkdir(audit, { recursive: true }); await writeFile(join(audit, '00.bbbb2222.brief.json'), '{}'); await writeFile(join(audit, '00.bbbb2222.verdict.json'), plumbVerdict('reject'));
  const rejected = await next(state, '编写 00', gates(t.run));
  assert.deepEqual([rejected.actions.map((a) => a.label), c.attempts.write], [['编写 00'], 3]);
  await mkdir(audit, { recursive: true }); await writeFile(join(audit, '00.cccc3333.brief.json'), '{}'); await writeFile(join(audit, '00.cccc3333.verdict.json'), plumbVerdict('review'));
  assert.deepEqual((await next(state, '编写 00', gates(t.run))).actions.map((a) => a.label), ['审计 00']);
  await writeFile(join(audit, '00.cccc3333.verdict.json'), JSON.stringify({ steps: [{ n: 'a2', verdict: 'preserved', step_indices: [1], rationale: '合成：盲审判保住' }] }));
  ready = true;
  assert.deepEqual((await next(state, '审计 00', gates(t.run))).ready, ['00']);
  const collected = await collect(state, 'plans-reviewed');
  assert.deepEqual([collected.copied, collected.reviewed?.map((r) => [r.autoid, r.notes.length])], [1, [[c.autoid, 2]]], 'the final report can say which cases a second opinion decided');
});

test('a label that is not the one this tool gave, or a case not at that stage, is refused without touching anything', async () => {
  await world(1);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const t = tools(() => undefined);
  await assert.rejects(next(state, '03', gates(t.run)), /形如“重组 03”/);
  await assert.rejects(next(state, '编写 00', gates(t.run)), /这一条现在是 queued/);
  assert.equal(t.calls.length, 0);
});

test('the record status is read from the answer partitions, and a refused submission says so in the Hub words', () => {
  assert.deepEqual(recordStatus(null, 'x'), { satisfied: false, seen: 'Hub 的答复里没有机器可读部分' });
  assert.match(recordStatus({ acceptance: 'not_accepted', errors: [{ message: '形状不对', path: '/items/0', fix: '改形状' }] }, 'x').seen, /^整份提交没有被受理：形状不对（\/items\/0）；下一步：改形状$/);
});

const NEXT_PLAN = 'run_01planplanplanplanplan01';
const OPENED = { ...OPEN, ...OTHER_BED_DOCS, subject: 'agile:mindmap:900001', product: 'widget', build: 'Fixture_Build_A', booking: 'run_01bookingbookingbooking0', recompose_record: 'rec:' + 'a'.repeat(64) };
async function afterDevice(rows: (autoids: string[]) => unknown[], options: { count?: number; originalAutoids?: string[]; bookingDocuments?: () => typeof OTHER_BED_DOCS; judge?: 'model' | 'jev'; more?: (tool: string, args: string[]) => ToolRun | undefined } = {}) {
  await world(options.count ?? 3);
  const state = await initState('recompose-run', 'plan-run', options.judge === undefined ? OPEN : { ...OPEN, judge: options.judge }, 'synthetic-model');
  for (const c of state.cases) {
    c.stage = 'ready'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true;
    for (const dir of ['ready', 'plan']) { await mkdir(join('cases', c.k, dir), { recursive: true }); await writeFile(join('cases', c.k, dir, `${c.k}.json`), `{"plan":"${c.k} round 1"}`); }
  }
  await mkdir('returns-1'); await mkdir('notes'); await writeFile(join('notes', '01.json'), '{}');
  await writeFile(join('returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: rows(state.cases.map((c) => c.autoid)) }] }));
  const sources = Object.entries(OTHER_BED_DOCS).map(([slot, external]) => ({ slot, external, reference: 'src:' + external.split('@')[1] }));
  await writeFile(join(state.plan_dir, 'run.json'), JSON.stringify({ run: state.plan_run, sources }));
  let opens = 0, latestRun: Record<string, unknown> | null = null;
  const uncarried: string[] = [];
  const root = await makeSkills({ 'case-compile': '3.22.0', recompose: '1.3.0' });
  const project = compileProjection(options.originalAutoids ?? state.cases.map(c => c.autoid));
  const t = tools(async (tool, args, stdin) => {
    const at = (name: string) => args[args.indexOf(name) + 1]!;
    if (tool === 'open-compile.ts') {
      const write = process.stdout.write;
      let stdout = '';
      process.stdout.write = ((s: string) => { stdout += s; return true; }) as typeof write;
      try {
        const code = await openCompile(args, async () => stdin!.split('\n'), () => async (name, params) => {
          if (name === 'list_task_packs') return { failed: false, text: '', envelope: { booking_documents: [bookingRow(options.bookingDocuments?.() ?? OTHER_BED_DOCS)], packs: [{ id: 'case-compile', version: '3.22.0' }, { id: 'recompose', version: '1.3.0' }] } };
          assert.equal(name, 'start_run');
          assert.equal(params.pack, 'case-compile');
          assert.equal(params.predecessor, args.includes('--previous-plan') ? state.plan_run : at('--booking'));
          const items = project(params);
          opens++;
          latestRun = { run: opens === 1 ? NEXT_PLAN : `run_01planplanplanplanplan0${opens}`, items };
          return { failed: false, text: '', envelope: { run: latestRun } };
        }, root, async id => id === state.plan_run ? {
          run: id, pack: 'case-compile@3.22.0', predecessor: at('--booking'), lease_context: [{ mine: true, run: at('--booking') }],
          sources: [...sources, { slot: 'recomposition_run', reference: at('--recompose-record') }],
        } : latestRun?.run === id ? latestRun : null);
        return { code, stdout, stderr: '' };
      } finally {
        process.stdout.write = write;
      }
    }
    if (tool === 'download-run.ts') { mkdirSync(join(at('--out'), 'briefs'), { recursive: true }); writeFileSync(join(at('--out'), 'run.json'), JSON.stringify({ run: at('--run'), sources })); for (const c of state.cases) writeFileSync(join(at('--out'), 'briefs', `${c.k}.md`), '合成简报'); return ok(); }
    if (tool === 'carry-plans.ts') {
      mkdirSync(at('--plans'), { recursive: true });
      const again = (args.includes('--rework') ? at('--rework') : args.includes('--exclude') ? at('--exclude') : '').split(',').filter(Boolean);
      const carried = state.cases.filter((c) => !again.includes(c.autoid) && existsSync(join(at('--source-plans'), `${c.k}.json`)) && !uncarried.includes(c.k)).map((c) => { const file = join(at('--plans'), `${c.k}.json`), text = `{"plan":"${c.k} carried"}`; writeFileSync(file, text); return { autoid: c.autoid, file, sha256: createHash('sha256').update(text).digest('hex') }; });
      return ok(JSON.stringify({ schema: 'carry-plans@1', carried, needs_recheck: [], skipped: { rework: again } }));
    }
    return options.more?.(tool, args);
  });
  return { state, t, uncarried };
}
async function returned(dir: string, rows: unknown[]) {
  await mkdir(dir); await writeFile(join(dir, 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows }] }));
}

test('a device round is reworked by code: a new plan run, what passed carried, what did not pass written again with the plan that ran, the device returns and the analysis', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'inconc', report_check: { resolved: false } }, { item: c, verdict: 'none', not_executed: { aborted_by: { item: b, step: 3 } }, report_check: { resolved: false } }]);
  const step = await rework(state, OPENED, 'returns-1', 'notes', gates(t.run));
  assert.deepEqual([step.round, step.carried, step.reworked, step.actions.map((a) => a.label)], [2, ['00', '02'], ['01'], ['编写 01']], 'the case that ended the run is written again; the one never reached is carried, its plan was not shown wrong');
  assert.deepEqual([state.plan_run, state.plan_dir, state.plan_history], [NEXT_PLAN, join('rework-2', 'plan-run'), [{ run: OPEN.plan_run, dir: 'plan-run' }]]);
  assert.match(step.message, /^第 2 轮返工：新开脚本编写运行 run_01planplanplanplanplan01（rework-2[\\/]open-compile\.json），2 条通过的已结转，1 条没通过的带着上一轮计划和设备回传重新派编写。待派 1 个子代理/);
  assert.equal(state.open, join('rework-2', 'open-compile.json'));
  const downloaded = t.calls.filter((c) => c.tool === 'case-compile/download-run.ts');
  assert.deepEqual(downloaded.map((c) => c.args.slice(c.args.indexOf('--run'))), [['--run', NEXT_PLAN, '--out', join('rework-2', 'plan-run'), '--history-reuse', 'history']]);
  const opened = t.calls.find((c) => c.tool === 'case-compile/open-compile.ts')!;
  assert.deepEqual([opened.args.slice(opened.args.indexOf('--subject')), opened.stdin], [['--subject', 'agile:mindmap:900001', '--product', 'widget', '--build', 'Fixture_Build_A', '--booking', 'run_01bookingbookingbooking0', '--contract', OTHER_BED_DOCS.contract, '--inventory', OTHER_BED_DOCS.inventory, '--profile', OTHER_BED_DOCS.profile, '--recompose-run', OPEN.recompose_run, '--recompose-record', OPENED.recompose_record, '--out', join('rework-2', 'open-compile.json')], 'synthetic-token-1234\nsynthetic-plumb-key\n%JEV_API_KEY%\n'], 'the same mind map, build, booking and recompose run, and the three stdin lines: the Plumb key of a Plumb compile, the placeholder where a Jev key would be');
  const task = t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts').at(-1)!.args, at = (name: string) => task[task.indexOf(name) + 1];
  assert.deepEqual([at('--round'), at('--prior-plans'), at('--prior-returns'), at('--prior-notes'), at('--run'), at('--brief'), at('--task-file')], ['2', join('rework-2', 'prior-plans'), 'returns-1', 'notes', join('rework-2', 'plan-run'), join('rework-2', 'plan-run', 'briefs', '01.md'), join('tasks', 'write', '01-r2-1.md')]);
  assert.match(at('--note')!, /^Prior stop note: Device test execution round 1 did not pass \(verdict: inconc\)/);
  assert.deepEqual([readFileSync(join('cases', '00', 'ready', '00.json'), 'utf8'), state.cases.map((c) => c.device_rounds ?? 0)], ['{"plan":"00 carried"}', [1, 1, 0]], 'a case the runner never reached has not used a device round');
  assert.deepEqual(JSON.parse(readFileSync(join('rework-2', 'prior-plans', '01.json'), 'utf8')), { plan: '01 round 1', plan_run: OPEN.plan_run });
  await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"01 round 2"}');
  const written = await next(state, '编写 01', gates(t.run));
  assert.deepEqual(written.ready, ['00', '01', '02']);
  assert.deepEqual(written.ready, ['00', '01', '02']);
  const check = t.calls.filter((c) => c.tool === 'case-compile/check-plan.ts').at(-1)!.args;
  assert.equal(check[check.indexOf('--run') + 1], join('rework-2', 'plan-run'), 'the gates run against the new plan run');
  await collect(state, 'plans-2');
  assert.deepEqual(['00', '01', '02'].map((k) => readFileSync(join('plans-2', `${k}.json`), 'utf8')), ['{"plan":"00 carried"}', '{"plan":"01 round 2"}', '{"plan":"02 carried"}']);
});

test('after a round in batches the plan that ran is stamped with the run its batch was judged in, the run its job names, so that the brief of the next round takes the pair; a writer task that cannot be made stops its case and the pipeline goes on', async () => {
  const B1 = 'run_01batchbatchbatchbatch01', B2 = 'run_01batchbatchbatchbatch02', M1 = 'run_01mergemergemergemerge01', M2 = 'run_01mergemergemergemerge02';
  const { state, t } = await afterDevice(([a, b]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'pass' }]);
  const [, , third] = state.cases, ran = JSON.stringify({ item: third!.plan.item, handling: 'handled', slots: { plan: [{ text: '合成计划', data: { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [{ object: 'dut0', method: 'exec', args: ['widget host apply'], keywords: {}, description: '一步' }] } }] } });
  for (const dir of ['ready', 'plan']) await writeFile(join('cases', third!.k, dir, `${third!.k}.json`), ran);
  const index = (run: string, planRun: string, rows: unknown[]) => JSON.stringify({ schema: 'device-returns@1', run, jobs: [{ outcome: 'effective', plan_run: planRun, rows }] });
  await writeFile(join('returns-1', 'index.json'), index(M1, B1, state.cases.slice(0, 2).map((c) => ({ item: c.autoid, verdict: 'pass' }))));
  await mkdir('returns-1-b2'); await writeFile(join('returns-1-b2', 'index.json'), index(M2, B2, [{ item: third!.autoid, verdict: 'fail', sessions: {} }]));
  for (const [dir, batch, planRun, mergeRun] of [['merge-1', 1, B1, M1], ['merge-1-b2', 2, B2, M2]] as const) { await mkdir(dir); await writeFile(join(dir, 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: OPEN.plan_run, batch, batch_plan_run: planRun, merge_run: mergeRun })); }
  const step = await rework(state, OPENED, 'returns-1', 'notes', gates(t.run));
  assert.deepEqual([step.reworked, step.carried], [[third!.k], ['00', '01']]);
  const stamped = JSON.parse(readFileSync(join('rework-2', 'prior-plans', `${third!.k}.json`), 'utf8')) as Record<string, unknown>;
  assert.equal(stamped.plan_run, B2, 'the plan run of the batch the case ran in, by the merge record');
  // the pair as the brief tool checks it: the job of the batch names the same run; the compile\'s own plan run would be refused as another run\'s
  const ids = buildCaseIdSet(third!.autoid, { id: third!.plan.item, fields: { autoid: third!.autoid } }), returnsIndex = JSON.parse(readFileSync(join('returns-1-b2', 'index.json'), 'utf8')) as Record<string, unknown>;
  const evidence = (plan: unknown) => extractCaseDeviceEvidence({ round: 1, returnsIndex, caseIds: ids, sessionTexts: new Map(), logText: null, logPath: null, priorPlan: parsePriorPlanSnapshot(plan, ids) });
  assert.ok(evidence(stamped));
  assert.throws(() => evidence({ ...stamped, plan_run: OPEN.plan_run }), /plan_run mismatch/);

  // retried after it stopped, a case whose task the brief tool refuses stops again with the tool's words: the call ends in order, the state is kept, and the case is not retried twice
  const refused = tools((tool) => (tool === 'task-brief.ts' ? undefined : undefined));
  const failing: RunTool = async (skill, tool, args, stdin) => (tool === 'task-brief.ts' ? bad('参数无效：合成的拒绝原话') : refused.run(skill, tool, args, stdin));
  const stopped = state.cases.find((c) => c.k === third!.k)!;
  stopped.stage = 'stopped'; stopped.stopped = '合成：上一次停下'; delete stopped.action;
  const again = await retry(state, stopped.k, '再做一次', gates(failing));
  assert.deepEqual([again.stopped.map((row) => row.label.split(' ')[0]), stopped.stage, stopped.retried], [[stopped.k], 'stopped', state.plan_run]);
  assert.match(stopped.stopped ?? '', /^编写任务没有生成：生成编写任务失败（[0-9]+）：参数无效：合成的拒绝原话/);
});

const plansWith = (names: string[], description = '一步') => JSON.stringify({ item: 'doc:01', handling: 'handled', slots: { plan: [{ text: '合成计划', data: { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: names.map((name, n) => ({ object: 'dut0', method: 'exec', args: [`widget host ${name}`], keywords: {}, description: `${description} ${n + 1}` })) } }] } }, null, 2) + '\n';

test('the plan a reworked case ran is handed to its next writer with the long names back as length placeholders, and every other copy keeps its bytes', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  const right = expandText('{{domain:200|pfx|sfx}}').text, wrong = expandText('{{domain:204|pfx|sfx}}').text;
  const ran = plansWith([right, right, wrong, `x1.${right}`]);
  await writeFile(join('cases', '01', 'ready', '01.json'), ran);
  const step = await rework(state, OPENED, 'returns-1', 'notes', gates(t.run));
  assert.deepEqual(step.reworked, ['01']);
  const handed = readFileSync(join('rework-2', 'prior-plans', '01.json'), 'utf8'), holds = (part: string) => handed.split(part).length - 1;
  assert.ok(!handed.includes(right) && !handed.includes(wrong), 'no long name is left in what the writer reads');
  assert.deepEqual([holds('{{domain:200|pfx|sfx}}'), holds('{{domain:204|pfx|sfx}}'), holds('widget host x1.{{domain:200|pfx|sfx}}')], [3, 1, 1], 'the same name is the same placeholder and the one typed longer is another');
  assert.equal(JSON.parse(handed).plan_run, OPEN.plan_run);
  assert.equal(expandText(handed).text, JSON.stringify({ ...JSON.parse(ran), plan_run: OPEN.plan_run }, null, 1) + '\n', 'it expands back to the plan that ran, byte for byte');
  assert.equal(readFileSync(join('rework-2', 'source-plans', '01.json'), 'utf8'), ran, 'the source copy is the plan as it ran');
  assert.equal(readFileSync(join('cases', '01', 'ready', '01.json'), 'utf8'), ran, 'and so is the ready copy');
  for (const k of ['00', '02']) {
    assert.equal(readFileSync(join('rework-2', 'source-plans', `${k}.json`), 'utf8'), `{"plan":"${k} round 1"}`);
    assert.equal(readFileSync(join('cases', k, 'ready', `${k}.json`), 'utf8'), `{"plan":"${k} carried"}`, 'what was carried is what the carry wrote');
    assert.equal(existsSync(join('rework-2', 'prior-plans', `${k}.json`)), false, 'a case that passed has no prior plan');
  }
  const task = t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts').at(-1)!.args;
  assert.equal(task[task.indexOf('--prior-plans') + 1], join('rework-2', 'prior-plans'), 'the writer is pointed at the collapsed copy');
});

test('the shape of a real run: the name typed wrong, only inside a longer token, is handed over as the placeholder of the fixed parts found elsewhere', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  const right = expandText('{{domain:200|pfx|sfx}}').text, wrong = expandText('{{domain:204|pfx|sfx}}').text;
  const ran = plansWith([right, `x1.${right}`, `x1.${wrong}`, right]);
  await writeFile(join('cases', '01', 'ready', '01.json'), ran);
  await rework(state, OPENED, 'returns-1', 'notes', gates(t.run));
  const handed = readFileSync(join('rework-2', 'prior-plans', '01.json'), 'utf8'), holds = (part: string) => handed.split(part).length - 1;
  assert.deepEqual([holds('{{domain:200|pfx|sfx}}'), holds('"widget host x1.{{domain:200|pfx|sfx}}"'), holds('"widget host x1.{{domain:204|pfx|sfx}}"'), holds('{{domain:207')], [3, 1, 1, 0], 'the name that is longer by four characters is told apart, behind the same extra characters');
  assert.equal(expandText(handed).text, JSON.stringify({ ...JSON.parse(ran), plan_run: OPEN.plan_run }, null, 1) + '\n');
  assert.equal(readFileSync(join('rework-2', 'source-plans', '01.json'), 'utf8'), ran, 'the source copy keeps its bytes');
});

test('a plan that cannot be proved to expand back to its own bytes is handed to the writer as the bytes it has', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  const right = expandText('{{domain:200|pfx|sfx}}').text;
  const ran = plansWith([right, right], '一步，占位 {{name:10}} 写在说明里');
  await writeFile(join('cases', '01', 'ready', '01.json'), ran);
  await rework(state, OPENED, 'returns-1', 'notes', gates(t.run));
  assert.equal(readFileSync(join('rework-2', 'prior-plans', '01.json'), 'utf8'), JSON.stringify({ ...JSON.parse(ran), plan_run: OPEN.plan_run }, null, 1) + '\n', 'the placeholder the plan holds would expand to another text, so nothing is collapsed');
});

test('a reworked case whose task cannot be generated stops with the tool\'s words; the others are dispatched and the round is kept', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'fail' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  await writeFile(join('notes', '00.json'), '{}');
  const run: RunTool = async (skill, tool, args, stdin) => {
    if (tool === 'task-brief.ts' && args[args.indexOf('--case') + 1] === state.cases[0]!.autoid) return bad('参数无效：--prior-notes 文件 notes/00.json 缺少 cases 或归因字段（judged/remedy）。');
    return t.run(skill, tool, args, stdin);
  };
  const step = await rework(state, OPENED, 'returns-1', 'notes', gates(run));
  assert.deepEqual([step.reworked, step.actions.map((a) => a.label), step.carried], [['00', '01'], ['编写 01'], ['02']], 'the case whose task was generated is dispatched');
  assert.deepEqual(step.stopped.map((row) => row.label.slice(0, 2)), ['00']);
  assert.match(step.stopped[0]!.reason, /^第 2 轮的编写任务没有生成：生成编写任务失败（.*）：参数无效：--prior-notes 文件 notes\/00\.json 缺少 cases 或归因字段/);
  assert.deepEqual([state.plan_run, state.cases.map((c) => c.stage)], [NEXT_PLAN, ['stopped', 'writing', 'ready']], 'the new run and what was carried are kept');
  const again = await retry(state, '00', '模型决定：归因文件已补字段', gates(t.run));
  assert.deepEqual(again.actions.map((a) => a.label), ['编写 00']);
  const task = t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts').at(-1)!.args;
  assert.deepEqual([task[task.indexOf('--round') + 1], task[task.indexOf('--prior-notes') + 1]], ['2', 'notes']);
});

test('what the local check noticed about a plan that did not pass goes into its next task with the round\'s returns', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  const seen: string[] = [];
  const run: RunTool = async (skill, tool, args, stdin) => {
    if (tool === 'check-plan.ts' && !existsSync('rework-2/carried')) { seen.push(args.join(' ')); return ok(JSON.stringify({ mode: 'plan', ok: true, advice: ['主机命令访问 192.0.2.70；本条的设备命令里没有出现这个地址。设备在每条用例开始前会被清理'] })); }
    return t.run(skill, tool, args, stdin);
  };
  const step = await rework(state, OPENED, 'returns-1', 'notes', gates(run));
  assert.deepEqual(step.reworked, ['01']);
  assert.deepEqual(seen, [`--file ${join('cases', '01', 'plan', '01.json')} --run plan-run`], 'only the plan that did not pass is looked at, against the run it was written for');
  const task = t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts').at(-1)!.args;
  const note = task[task.indexOf('--note') + 1]!;
  assert.match(note, /Device test execution round 1 did not pass \(verdict: fail\); see the task file for this round's plan, device returns, and failure analysis\. Plan check observations: 主机命令访问 192\.0\.2\.70；本条的设备命令里没有出现这个地址/);
});

test('a rework round whose carry refuses leaves nothing behind, and the saved state opens it again', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  const saved = structuredClone(state);
  let carries = 0;
  const run: RunTool = async (skill, tool, args, stdin) => (tool === 'carry-plans.ts' && ++carries === 1 ? bad('参数无效：合成的结转拒绝。') : t.run(skill, tool, args, stdin));
  await assert.rejects(rework(state, OPENED, 'returns-1', 'notes', gates(run)), /结转没有做成：参数无效：合成的结转拒绝/);
  assert.equal(existsSync('rework-2'), false, 'the half-opened round is removed');
  const again = await rework(saved, OPENED, 'returns-1', 'notes', gates(run));
  assert.deepEqual([again.round, again.reworked, again.carried, saved.plan_run, saved.open], [2, ['01'], ['00', '02'], 'run_01planplanplanplanplan02', join('rework-2', 'open-compile.json')], 'the second open is a plan run of its own');
});

test('a job that was not dispatched is no device round; a round all cases passed needs no rework', async () => {
  const none = await afterDevice(() => []);
  await writeFile(join('returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'not_dispatched', missing_facts: [{ fact: '该床尚未恢复，不能派发：合成原因' }], rows: [] }] }));
  await assert.rejects(rework(none.state, OPENED, 'returns-1', undefined, gates(none.t.run)), /returns-1 里没有一轮测试执行的结果：这次测试执行没有发到设备（该床尚未恢复，不能派发：合成原因），不算一轮测试执行，也不返工/);
  assert.equal(none.t.calls.length, 0, 'nothing is opened');
  const passed = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })));
  const all = await rework(passed.state, OPENED, 'returns-1', undefined, gates(passed.t.run));
  assert.deepEqual([all.actions.length, all.reworked, passed.t.calls.length, passed.state.plan_run], [0, [], 0, OPEN.plan_run]);
  assert.match(all.message, /^这一轮测试执行 3 条全部通过，没有要返工的$/, 'the closing step is named');
});

test('a round with no failure but incomplete reports opens the delivery volume without them, and the cases that passed are verified again as one workbook', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'inconc', report_check: { resolved: false } }, { item: c, verdict: 'none', not_executed: { aborted_by: { item: a, step: 2 } }, report_check: { resolved: false } }]);
  const [a, b, c] = state.cases.map((row) => row.autoid);
  const step = await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
  assert.deepEqual([step.reworked, step.carried, step.actions.length, state.volume, state.plan_run], [[], ['00'], 0, { n: 1 }, NEXT_PLAN]);
  assert.match(step.message, /^第 1 次交付用的测试执行：2 条不放进自动化用例 Excel（01、02），1 条已原样结转到新开的脚本编写运行 run_01planplanplanplanplan01（deliver-1[\\/]open-compile\.json）。就绪 1 条，2 条不放进自动化用例 Excel$/);
  assert.deepEqual(state.cases.map((row) => [row.stage, row.excluded]), [['ready', undefined], ['excluded', '测试执行第 1 轮的报告不完整、没有得出结论（判定：没有得出结论）'], ['excluded', '测试执行第 1 轮的报告不完整、没有得出结论（判定：未执行）']]);
  const opened = t.calls.find((call) => call.tool === 'case-compile/open-compile.ts')!.args;
  assert.equal(opened[opened.indexOf('--exclude') + 1], [b, c].join(','), 'the cases without a verdict are left out of the new run');
  assert.deepEqual(state.cases.map((row) => row.device_rounds ?? 0), [1, 0, 0], 'a case without a verdict used no device round');
  await returned('returns-2', [{ item: a, verdict: 'pass' }]);
  const verified = await rework(state, { ...OPENED, plan_run: NEXT_PLAN }, 'returns-2', undefined, gates(t.run));
  assert.match(verified.message, /^交付用的自动化用例 Excel 整份测试执行正确：1 条在同一次测试执行里逐条正确（另有 2 条不放进这份 Excel）$/, 'what is not delivered is counted');
});

test('multi-batch rework sets an unsent batch case aside without re-authoring while carrying passing cases and reworking failed ones', async () => {
  const { state, t } = await afterDevice(([a]) => [{ item: a, verdict: 'pass' }]);
  const [a, b, c] = state.cases.map((row) => row.autoid);
  const openBatched = { ...OPENED, batches: [{ batch: 1, cases: [a] }, { batch: 2, cases: [b] }, { batch: 3, cases: [c] }] };
  await mkdir('returns-1-b2');
  await writeFile(join('returns-1-b2', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'not_dispatched', ended: 'done', missing_facts: [{ fact: '合成：工程师身份未核实' }], rows: [] }] }));
  await mkdir('returns-1-b3');
  await writeFile(join('returns-1-b3', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: [{ item: c, verdict: 'fail' }] }] }));
  const step = await rework(state, openBatched, 'returns-1', undefined, gates(t.run));
  assert.deepEqual([step.carried, step.reworked], [['00'], ['02']]);
  assert.equal(state.cases[1]!.stage, 'excluded');
  assert.match(state.cases[1]!.excluded ?? '', /合成：工程师身份未核实/);
  const opened = t.calls.find((call) => call.tool === 'case-compile/open-compile.ts')!.args;
  assert.equal(opened[opened.indexOf('--exclude') + 1], b);
});

test('a case that stops again after its one retry leaves this compile: reopen opens a plan run without it, carries the others, and later tasks read their brief where the new run put it', async () => {
  const { state, t } = await afterDevice(() => []);
  state.open = 'open-compile.json';
  const [a, b, c] = state.cases.map((row) => row.autoid);
  const run: RunTool = async (skill, tool, args, stdin) => {
    const done = await t.run(skill, tool, args, stdin);
    if (tool === 'download-run.ts') { const out = args[args.indexOf('--out') + 1]!; mkdirSync(join(out, 'items'), { recursive: true }); [state.cases[0]!, state.cases[2]!].forEach((row, n) => writeFileSync(join(out, 'items', `0${n}.json`), JSON.stringify({ id: row.plan.item }))); }
    return done;
  };
  const s = state.cases[1]!;
  s.stage = 'stopped'; s.attempts = { recompose: 1, write: 5 }; s.stopped = '脚本编写 5 次仍未通过：合成原因';
  assert.match(summary(state, []).message, /停下 1 条/);
  await assert.rejects(reopen(state, OPENED, undefined, gates(run)), /01 停下后还没有 retry 过/);
  assert.deepEqual((await retry(state, '01', '模型决定：合成改法', gates(run))).actions.map((x) => x.label), ['编写 01']);
  s.stage = 'stopped'; s.stopped = '脚本编写 5 次仍未通过：合成第二次';
  const told = summary(state, []);
  assert.deepEqual(told.stopped, [{ label: `01 ${b}`, reason: '脚本编写 5 次仍未通过：合成第二次', retried: true }]);
  assert.match(told.message, /停下 1 条（1 条已重试）$/);
  await assert.rejects(retry(state, '01', '模型决定：再来', gates(run)), /01 在这次脚本编写运行里 retry 过一次又停下，不再 retry/);
  const step = await reopen(state, OPENED, undefined, gates(run));
  assert.match(step.message, /^新开脚本编写运行 run_01planplanplanplanplan01（reopen-1[\\/]open-compile\.json）：2 条就绪的计划已原样结转；retry 后又停下的 1 条不进这次编译（01）。就绪 2 条，1 条不放进自动化用例 Excel$/);
  assert.deepEqual([state.plan_run, state.open, s.stage, s.excluded], [NEXT_PLAN, join('reopen-1', 'open-compile.json'), 'excluded', 'retry 后仍停下：脚本编写 5 次仍未通过：合成第二次']);
  const opened = t.calls.find((call) => call.tool === 'case-compile/open-compile.ts')!.args;
  assert.equal(opened[opened.indexOf('--exclude') + 1], b);
  const carry = t.calls.find((call) => call.tool === 'case-compile/carry-plans.ts')!.args;
  assert.deepEqual(carry, ['--source', 'plan-run', '--target', join('reopen-1', 'plan-run'), '--plans', join('reopen-1', 'carried'), '--source-plans', join('reopen-1', 'source-plans'), '--exclude', b]);
  assert.deepEqual(state.cases.map((row) => row.run_index), [undefined, undefined, '01'], 'the run without 01 holds 02 at its second place');
  const collected = await collect(state, 'plans-reopened');
  assert.deepEqual([readdirSync('plans-reopened').sort(), collected.excluded], [['00.json', '02.json'], [{ autoid: b, reason: 'retry 后仍停下：脚本编写 5 次仍未通过：合成第二次' }]]);
  await returned('returns-2', [{ item: a, verdict: 'pass' }, { item: c, verdict: 'fail' }]);
  const again = await rework(state, { ...OPENED, plan_run: NEXT_PLAN }, 'returns-2', undefined, gates(run));
  assert.deepEqual(again.reworked, ['02']);
  const reopened = t.calls.filter((call) => call.tool === 'case-compile/open-compile.ts').at(-1)!.args;
  assert.equal(reopened[reopened.indexOf('--exclude') + 1], b, 'a later round keeps the case out');
  const task = t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts').at(-1)!.args;
  assert.deepEqual([task[task.indexOf('--brief') + 1], task[task.indexOf('--out') + 1]], [join('rework-2', 'plan-run', 'briefs', '01.md'), join('cases', '02', 'plan', '02.json')]);
  await assert.rejects(retry(state, '01', '模型决定：再写一次', gates(run)), /01 不在交付用的自动化用例 Excel 里（retry 后仍停下：/);
});

test('a merge the Hub refuses in the merge run is reopened by code: a new plan run, the other plans carried, the refused ones written again with the Hub words', async () => {
  const { state, t } = await afterDevice(() => []);
  state.open = 'open-compile.json';
  const b = state.cases[1]!.autoid;
  await writeFile('refused.json', JSON.stringify({ schema: 'merge-refused@1', plan_run: OPEN.plan_run, merge_run: 'run_01mergemergemergemerge0', cases: [{ item: 'doc:01', requirement: 'workbook_verified', words: '合成：工作簿第 3 行和计划不一致' }] }));
  await writeFile('refused-other.json', JSON.stringify({ plan_run: 'run_01otherotherotherother0', cases: [{ item: 'doc:01', words: '合成' }] }));
  await assert.rejects(reopen(structuredClone(state), OPENED, 'refused-other.json', gates(t.run)), /不是这一轮合并写的（它的脚本编写运行应是 run_01planplanplanplanplan00）/);
  const busy = structuredClone(state); busy.cases[0]!.stage = 'writing';
  await assert.rejects(reopen(busy, OPENED, 'refused.json', gates(t.run)), /还有 1 条没走完流水线（00）/);
  assert.equal(t.calls.length, 0, 'nothing is opened before the state allows it');
  const step = await reopen(state, OPENED, 'refused.json', gates(t.run));
  assert.deepEqual([step.actions.map((x) => x.label), state.plan_run, state.open, state.cases.map((row) => row.stage)], [['编写 01'], NEXT_PLAN, join('reopen-1', 'open-compile.json'), ['ready', 'writing', 'ready']]);
  assert.match(step.message, /^新开脚本编写运行 run_01planplanplanplanplan01（reopen-1[\\/]open-compile\.json）：2 条就绪的计划已原样结转，1 条带着 Hub 的原话重新派编写。待派 1 个子代理/);
  const opened = t.calls.find((call) => call.tool === 'case-compile/open-compile.ts')!.args;
  assert.equal(opened.includes('--exclude'), false);
  const carry = t.calls.find((call) => call.tool === 'case-compile/carry-plans.ts')!.args;
  assert.deepEqual(carry.slice(-2), ['--rework', b]);
  const task = t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts').at(-1)!.args;
  assert.deepEqual([task[task.indexOf('--note') + 1], task[task.indexOf('--brief') + 1]], ['Rework basis: Hub merge refusal: 合成：工作簿第 3 行和计划不一致', join('reopen-1', 'plan-run', 'briefs', '01.md')]);
  await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"01 again"}');
  const written = await next(state, '编写 01', gates(t.run));
  assert.deepEqual(written.ready, ['00', '01', '02']);
});

test('a case that used its last round leaves the delivery volume, which is opened by code: the others are carried as they are, collected alone and verified as one workbook', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  state.cases[1]!.device_rounds = 2;
  const [a, b, c] = state.cases.map((row) => row.autoid);
  const ended = await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
  assert.deepEqual([ended.gave_up.map((g) => g.label.slice(0, 2)), ended.actions.length, ended.carried, ended.all_done], [['01'], 0, ['00', '02'], true]);
  assert.deepEqual(state.cases.map((row) => [row.stage, row.excluded]), [['ready', undefined], ['excluded', '测试执行 3 轮仍未通过（最后一轮判定：未通过）'], ['ready', undefined]]);
  assert.deepEqual([state.volume, state.plan_run, state.plan_dir, state.cases.map((row) => row.device_rounds ?? 0)], [{ n: 1 }, NEXT_PLAN, join('deliver-1', 'plan-run'), [1, 3, 1]]);
  assert.equal(state.open, join('deliver-1', 'open-compile.json'));
  assert.match(ended.message, /^第 1 次交付用的测试执行：1 条不放进自动化用例 Excel（01），2 条已原样结转到新开的脚本编写运行 run_01planplanplanplanplan01（deliver-1[\\/]open-compile\.json）。就绪 2 条，1 条不放进自动化用例 Excel$/);
  assert.deepEqual(ended.excluded, [{ label: `01 ${b}`, reason: '测试执行 3 轮仍未通过（最后一轮判定：未通过）' }]);
  const opened = t.calls.find((call) => call.tool === 'case-compile/open-compile.ts')!.args;
  assert.deepEqual(opened.slice(opened.indexOf('--exclude'), opened.indexOf('--exclude') + 2), ['--exclude', b], 'the new plan run is opened without the case that did not pass');
  const carry = t.calls.find((call) => call.tool === 'case-compile/carry-plans.ts')!.args;
  assert.deepEqual(carry, ['--source', 'plan-run', '--target', join('deliver-1', 'plan-run'), '--plans', join('deliver-1', 'carried'), '--source-plans', join('deliver-1', 'source-plans'), '--exclude', b], 'no briefs options: each plan carries its own fidelity judgment');
  assert.deepEqual(readdirSync(join('deliver-1', 'source-plans')).sort(), ['00.json', '02.json']);
  const download = t.calls.find((call) => call.tool === 'case-compile/download-run.ts')!.args;
  assert.deepEqual(download.slice(-2), ['--history-reuse', 'history'], 'the history of the compile is reused, the Hub is not asked again');
  assert.equal(t.calls.some((call) => call.tool === 'case-compile/task-brief.ts'), false, 'nothing is written again');
  const collected = await collect(state, 'plans-v1');
  assert.deepEqual([collected.copied, collected.excluded, readdirSync('plans-v1').sort()], [2, [{ autoid: b, reason: '测试执行 3 轮仍未通过（最后一轮判定：未通过）' }], ['00.json', '02.json']]);
  await assert.rejects(retry(state, '01', '模型决定：再写一次', gates(t.run)), /01 不在交付用的自动化用例 Excel 里（测试执行 3 轮仍未通过（最后一轮判定：未通过）），不再重写；它照实进报告/);
  await returned('returns-2', [{ item: a, verdict: 'pass' }, { item: c, verdict: 'pass' }]);
  const calls = t.calls.length;
  const verified = await rework(state, { ...OPENED, plan_run: NEXT_PLAN }, 'returns-2', undefined, gates(t.run));
  assert.match(verified.message, /^交付用的自动化用例 Excel 整份测试执行正确：2 条在同一次测试执行里逐条正确（另有 1 条不放进这份 Excel）$/);
  assert.deepEqual([state.volume, t.calls.length, state.cases.map((row) => row.device_rounds ?? 0), verified.actions.length], [{ n: 1, result: 'passed' }, calls, [1, 3, 1], 0]);
  await assert.rejects(rework(state, { ...OPENED, plan_run: NEXT_PLAN }, 'returns-2', undefined, gates(t.run)), /交付用的自动化用例 Excel 已经整份测试执行正确，不再返工/);
});

test('a delivery volume in which a case fails is opened again without it until MAX_VOLUMES; the last one that fails ends the device runs', async () => {
  const { state, t } = await afterDevice(([a, b, c, d]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }, { item: d, verdict: 'pass' }], { count: 4 });
  state.cases[1]!.device_rounds = 2;
  const [a, b, c, d] = state.cases.map((row) => row.autoid);
  await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
  await returned('returns-2', [{ item: a, verdict: 'pass' }, { item: c, verdict: 'fail' }, { item: d, verdict: 'pass' }]);
  const second = await rework(state, { ...OPENED, plan_run: NEXT_PLAN }, 'returns-2', undefined, gates(t.run));
  assert.match(second.message, /^第 2 次交付用的测试执行：1 条不放进自动化用例 Excel（02），2 条已原样结转到新开的脚本编写运行 run_01planplanplanplanplan02（deliver-2[\\/]open-compile\.json）/);
  assert.deepEqual(state.cases.map((row) => [row.stage, row.excluded]), [['ready', undefined], ['excluded', '测试执行 3 轮仍未通过（最后一轮判定：未通过）'], ['excluded', '交付用的测试执行第 1 次没有通过（判定：未通过）'], ['ready', undefined]]);
  assert.deepEqual([state.volume, state.plan_run, state.cases.map((row) => row.device_rounds ?? 0)], [{ n: 2 }, 'run_01planplanplanplanplan02', [1, 3, 1, 1]], 'a volume verification is no writing round');
  const opened = t.calls.filter((call) => call.tool === 'case-compile/open-compile.ts').at(-1)!.args;
  assert.equal(opened[opened.indexOf('--exclude') + 1], [b, c].join(','), 'both cases outside the volume are excluded from the new run');
  assert.deepEqual(readdirSync(join('deliver-2', 'source-plans')).sort(), ['00.json', '03.json']);
  await returned('returns-3', [{ item: a, verdict: 'pass' }, { item: d, verdict: 'fail' }]);
  const third = await rework(state, { ...OPENED, plan_run: 'run_01planplanplanplanplan02' }, 'returns-3', undefined, gates(t.run));
  assert.match(third.message, /^第 3 次交付用的测试执行：1 条不放进自动化用例 Excel（03），1 条已原样结转到新开的脚本编写运行 run_01planplanplanplanplan03（deliver-3[\\/]open-compile\.json）/);
  assert.equal(state.volume?.n, 3);
  await returned('returns-4', [{ item: a, verdict: 'fail' }]);
  const calls = t.calls.length;
  const over = await rework(state, { ...OPENED, plan_run: 'run_01planplanplanplanplan03' }, 'returns-4', undefined, gates(t.run));
  assert.match(over.message, /^第 3 次交付用的测试执行仍有 1 条没有通过（00），测试执行到此为止：没有整份检查正确的交付用自动化用例 Excel$/);
  assert.deepEqual([state.volume?.result, t.calls.length, existsSync('deliver-4')], ['failed', calls, false]);
  await assert.rejects(rework(state, { ...OPENED, plan_run: 'run_01planplanplanplanplan03' }, 'returns-4', undefined, gates(t.run)), /交付用的自动化用例 Excel 3 次测试执行都没有整份正确，测试执行到此为止/);
  // a state saved under the earlier cap of two, read by this one, says how many ran and not what the cap is now
  const saved = structuredClone(state); saved.volume = { n: 2, result: 'failed' };
  await assert.rejects(rework(saved, { ...OPENED, plan_run: 'run_01planplanplanplanplan03' }, 'returns-4', undefined, gates(t.run)), /交付用的自动化用例 Excel 2 次测试执行都没有整份正确/);
});

test('no delivery volume when nothing passed; a carry that refuses leaves nothing behind; a plan the carry does not take passes the gates of the new run again', async () => {
  const none = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'fail' })));
  for (const row of none.state.cases) row.device_rounds = 2;
  const nothing = await rework(none.state, OPENED, 'returns-1', undefined, gates(none.t.run));
  assert.match(nothing.message, /^共有 3 条，全部未通过测试执行，没有可交付的自动化用例$/);
  assert.deepEqual([none.t.calls.length, none.state.volume, none.state.cases.map((row) => row.stage), existsSync('deliver-1')], [0, undefined, ['excluded', 'excluded', 'excluded'], false]);

  const refused = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  refused.state.cases[1]!.device_rounds = 2;
  const before = structuredClone(refused.state);
  let carries = 0;
  const run: RunTool = async (skill, tool, args, stdin) => (tool === 'carry-plans.ts' && ++carries === 1 ? bad('参数无效：--source 与 --target 绑定的输入不一致，拒绝结转。') : refused.t.run(skill, tool, args, stdin));
  await assert.rejects(rework(refused.state, OPENED, 'returns-1', undefined, gates(run)), /结转没有做成：参数无效：--source 与 --target 绑定的输入不一致/);
  assert.equal(existsSync('deliver-1'), false, 'the half-opened volume is removed');
  refused.uncarried.push('02');
  const again = await rework(before, OPENED, 'returns-1', undefined, gates(run));
  assert.deepEqual([again.carried, before.volume?.n, before.cases.map((row) => row.stage)], [['00'], 1, ['ready', 'excluded', 'ready']]);
  assert.match(again.message, /1 条已原样结转到新开的脚本编写运行 .*，1 条重新过关口/);
  const regated = refused.t.calls.filter((call) => call.tool === 'case-compile/check-plan.ts').at(-1)!.args;
  assert.deepEqual([regated[regated.indexOf('--file') + 1], regated[regated.indexOf('--run') + 1]], [join('cases', '02', 'plan', '02.json'), join('deliver-1', 'plan-run')], 'the plan the carry did not take is checked against the new run, not written again');
  assert.equal(refused.t.calls.some((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('脚本编写')), false);
});

// A compile of part of a mind map: the words the user gave, kept as they were, and the cases they name; one case left out when it was opened.
const LEFT_OUT = '990000000000009001';
const SCOPE = { words: '只编这三条：“登录后改密码”、"退出" 和 a\\b（第二行\n还有一行 ）', cases: ['990000000000001000', '990000000000001001', '990000000000001002', LEFT_OUT] };
const outsideScope = (call: string[]) => flagOf(call, '--exclude')!.split(',').filter((autoid) => !(JSON.parse(readFileSync(flagOf(call, '--scope')!, 'utf8')) as typeof SCOPE).cases.includes(autoid));
// The version line and the three named documents the first open may have been given instead of the defaults.
const NAMES = ['version', 'contract', 'inventory', 'profile'] as const;
const NAMED = { version: '3.2', ...OTHER_BED_DOCS } as const;
const namedFlags = (args: string[]) => NAMES.map((name) => flagOf(args, `--${name}`));
const flagOf = (args: string[], name: string): string | undefined => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const openCalls = (calls: Array<{ tool: string; args: string[] }>) => calls.filter((call) => call.tool === 'case-compile/open-compile.ts').map((call) => call.args);

test('a compile of part of a mind map keeps its scope and its left-out cases in every plan run a rework opens, and the record of each open says so for the next', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }], { originalAutoids: SCOPE.cases });
  const first = { ...OPENED, scope: SCOPE, exclude: [LEFT_OUT] };
  await rework(state, first, 'returns-1', 'notes', gates(t.run));
  const [opened] = openCalls(t.calls);
  assert.equal(flagOf(opened!, '--scope'), join('rework-2', 'compile-scope.json'), 'the scope is a file of the round\'s own directory');
  assert.equal(flagOf(opened!, '--exclude'), LEFT_OUT);
  const text = readFileSync(join('rework-2', 'compile-scope.json'), 'utf8');
  assert.deepEqual(JSON.parse(text), SCOPE);
  assert.ok(text.includes(JSON.stringify(SCOPE.words)), 'the words are written as the user gave them');
  const recorded = JSON.parse(readFileSync(state.open!, 'utf8'));
  assert.equal(recorded.items, 3);
  assert.deepEqual([recorded.scope, recorded.exclude], [SCOPE, [LEFT_OUT]], 'the next open wrote both down again');

  // The round after it starts from that record, and keeps both.
  await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"01 round 2"}');
  await next(state, '编写 01', gates(t.run));
  await returned('returns-2', state.cases.map((c) => ({ item: c.autoid, verdict: c.k === '01' ? 'fail' : 'pass' })));
  await rework(state, recorded, 'returns-2', undefined, gates(t.run));
  const again = openCalls(t.calls)[1]!;
  assert.equal(flagOf(again, '--scope'), join('rework-3', 'compile-scope.json'));
  assert.deepEqual(JSON.parse(readFileSync(join('rework-3', 'compile-scope.json'), 'utf8')), SCOPE);
  assert.equal(flagOf(again, '--exclude'), LEFT_OUT);
  assert.deepEqual([JSON.parse(readFileSync(state.open!, 'utf8')).scope], [SCOPE]);
});

test('a reopen and a delivery volume keep the scope too, and merge the left-out cases of the record with the ones this pipeline dropped, each once and in the order met', async () => {
  // reopen: the case that stopped again is dropped; the record's own left-out case stays first
  const { state, t } = await afterDevice(() => [], { originalAutoids: SCOPE.cases });
  state.open = 'open-compile.json';
  const [a, b, c] = state.cases.map((row) => row.autoid);
  const s = state.cases[1]!;
  s.stage = 'stopped'; s.attempts = { recompose: 1, write: 5 }; s.stopped = '脚本编写 5 次仍未通过：合成原因'; s.retried = OPEN.plan_run;
  await reopen(state, { ...OPENED, scope: SCOPE, exclude: [LEFT_OUT] }, undefined, gates(t.run));
  const [opened] = openCalls(t.calls);
  assert.equal(flagOf(opened!, '--scope'), join('reopen-1', 'compile-scope.json'));
  assert.deepEqual(JSON.parse(readFileSync(join('reopen-1', 'compile-scope.json'), 'utf8')), SCOPE);
  assert.equal(flagOf(opened!, '--exclude'), `${LEFT_OUT},${b}`);
  assert.deepEqual(outsideScope(opened!), [], 'every left-out case is a case of the scope the same call carries');
  const carry = t.calls.find((call) => call.tool === 'case-compile/carry-plans.ts')!.args;
  assert.equal(flagOf(carry, '--exclude'), b, 'only the case this pipeline dropped is left out of the carry, the record\'s one was never in the plans');
  // a later round: the record now lists the dropped case too, and it is still one entry
  const recorded = JSON.parse(readFileSync(state.open, 'utf8'));
  assert.equal(recorded.items, 2);
  assert.deepEqual([recorded.scope, recorded.exclude], [SCOPE, [LEFT_OUT, b]]);
  await returned('returns-2', [{ item: a, verdict: 'pass' }, { item: c, verdict: 'fail' }]);
  await rework(state, recorded, 'returns-2', undefined, gates(t.run));
  const later = openCalls(t.calls)[1]!;
  assert.deepEqual([flagOf(later, '--scope'), flagOf(later, '--exclude')], [join('rework-2', 'compile-scope.json'), `${LEFT_OUT},${b}`]);
  assert.deepEqual(JSON.parse(readFileSync(join('rework-2', 'compile-scope.json'), 'utf8')), SCOPE);

  // delivery volume: the case that used its last round is dropped
  const volume = await afterDevice(([x, y, z]) => [{ item: x, verdict: 'pass' }, { item: y, verdict: 'fail' }, { item: z, verdict: 'pass' }], { originalAutoids: SCOPE.cases });
  volume.state.cases[1]!.device_rounds = 2;
  const dropped = volume.state.cases[1]!.autoid;
  await rework(volume.state, { ...OPENED, scope: SCOPE, exclude: [LEFT_OUT, dropped] }, 'returns-1', undefined, gates(volume.t.run));
  const [deliver] = openCalls(volume.t.calls);
  assert.equal(flagOf(deliver!, '--scope'), join('deliver-1', 'compile-scope.json'));
  assert.deepEqual(JSON.parse(readFileSync(join('deliver-1', 'compile-scope.json'), 'utf8')), SCOPE);
  assert.equal(flagOf(deliver!, '--exclude'), `${LEFT_OUT},${dropped}`, 'a case in both lists is named once');
  assert.deepEqual(outsideScope(deliver!), [], 'every left-out case is a case of the scope the same call carries');
  assert.equal(JSON.parse(readFileSync(volume.state.open!, 'utf8')).items, 2);
  assert.equal(volume.state.volume?.n, 1);
});

test('rework preserves absent optional parameters and refuses malformed opening records before starting', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  for (const [broken, said] of [[{ scope: { words: 1, cases: [] } }, /--open 里的 scope 不是 \{"words":"…","cases":\[…\]\} 的形状/], [{ scope: { words: '范围', cases: [7] } }, /--open 里的 scope 不是/], [{ exclude: LEFT_OUT }, /--open 里的 exclude 不是 autoid 的列表/], [{ exclude: [LEFT_OUT, 5] }, /--open 里的 exclude 不是 autoid 的列表/], [{ version: 3.2 }, /--open 里的 version 不是版本线的名字/], [{ contract: '' }, /--open 里的 contract 缺少冻结的文档修订/], [{ inventory: ['doc:doc:x'] }, /--open 里的 inventory 缺少冻结的文档修订/], [{ profile: null }, /--open 里的 profile 缺少冻结的文档修订/]] as const) {
    await assert.rejects(rework(state, { ...OPENED, ...broken }, 'returns-1', undefined, gates(t.run)), said);
  }
  assert.deepEqual([openCalls(t.calls), existsSync('rework-2')], [[], false], 'nothing was opened and no directory was made');
  await rework(state, OPENED, 'returns-1', 'notes', gates(t.run));
  const [opened] = openCalls(t.calls);
  assert.deepEqual([opened!.includes('--scope'), opened!.includes('--exclude'), existsSync(join('rework-2', 'compile-scope.json'))], [false, false, false]);
  assert.deepEqual(namedFlags(opened!), [undefined, OTHER_BED_DOCS.contract, OTHER_BED_DOCS.inventory, OTHER_BED_DOCS.profile], 'the open record supplies its three revisions');
  const recorded = JSON.parse(readFileSync(state.open!, 'utf8'));
  assert.deepEqual(['scope', 'exclude', ...NAMES].filter((field) => field in recorded), ['contract','inventory','profile']);
});

test('rework refuses a missing or unpinned document even when a prior download exists', async () => {
  const { state, t } = await afterDevice(([a,b,c]) => [{item:a,verdict:'pass'},{item:b,verdict:'fail'},{item:c,verdict:'pass'}]);
  for (const value of [undefined, OTHER_BED_DOCS.contract.split('@')[0]]) {
    await assert.rejects(rework(state,{...OPENED,contract:value},'returns-1','notes',gates(t.run)),/contract.*修订/);
  }
  assert.deepEqual(openCalls(t.calls),[]);
});

test('a rework opens each round with the frozen documents from the opening record', async () => {
  for (const name of NAMES) {
    let head = OTHER_BED_DOCS;
    const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }], {bookingDocuments: () => head});
    const only = (other: string) => other === name ? NAMED[name] : undefined;
    await rework(state, { ...OPENED, [name]: NAMED[name] }, 'returns-1', 'notes', gates(t.run));
    assert.deepEqual(namedFlags(openCalls(t.calls)[0]!), [only('version'),OTHER_BED_DOCS.contract,OTHER_BED_DOCS.inventory,OTHER_BED_DOCS.profile]);
    const recorded = JSON.parse(readFileSync(state.open!, 'utf8'));
    assert.deepEqual(NAMES.map(field => recorded[field]), [only('version'),OTHER_BED_DOCS.contract,OTHER_BED_DOCS.inventory,OTHER_BED_DOCS.profile]);
    head = { ...OTHER_BED_DOCS, contract: 'doc:doc:other-contract@' + '9'.repeat(64), profile: 'doc:doc:other-profile@' + '8'.repeat(64) };
    await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"01 round 2"}');
    await next(state, '编写 01', gates(t.run));
    await returned('returns-2', state.cases.map((c) => ({ item: c.autoid, verdict: c.k === '01' ? 'fail' : 'pass' })));
    await rework(state, recorded, 'returns-2', undefined, gates(t.run));
    assert.deepEqual(namedFlags(openCalls(t.calls)[1]!), [only('version'),OTHER_BED_DOCS.contract,OTHER_BED_DOCS.inventory,OTHER_BED_DOCS.profile], `${name}: the second round forwards all three frozen revisions`);
    const nextOpen = JSON.parse(readFileSync(state.open!, 'utf8'));
    assert.deepEqual([nextOpen.contract,nextOpen.profile],[OTHER_BED_DOCS.contract,OTHER_BED_DOCS.profile]);
  }
});

test('a reopen and a delivery volume open the next plan run with the version line and the named documents too', async () => {
  const pinned = [NAMED.version,OTHER_BED_DOCS.contract,OTHER_BED_DOCS.inventory,OTHER_BED_DOCS.profile];
  const reopened = await afterDevice(() => []);
  reopened.state.open = 'open-compile.json';
  const stopped = reopened.state.cases[1]!;
  stopped.stage = 'stopped'; stopped.attempts = { recompose: 1, write: 5 }; stopped.stopped = '脚本编写 5 次仍未通过：合成原因'; stopped.retried = OPEN.plan_run;
  await reopen(reopened.state, { ...OPENED, ...NAMED }, undefined, gates(reopened.t.run));
  assert.deepEqual(namedFlags(openCalls(reopened.t.calls)[0]!), pinned);
  assert.deepEqual(NAMES.map((name) => JSON.parse(readFileSync(reopened.state.open!, 'utf8'))[name]), pinned, 'the record keeps the selected revisions');
  const volume = await afterDevice(([x, y, z]) => [{ item: x, verdict: 'pass' }, { item: y, verdict: 'fail' }, { item: z, verdict: 'pass' }], { originalAutoids: SCOPE.cases });
  volume.state.cases[1]!.device_rounds = 2;
  await rework(volume.state, { ...OPENED, ...NAMED, scope: SCOPE, exclude: [LEFT_OUT] }, 'returns-1', undefined, gates(volume.t.run));
  const [deliver] = openCalls(volume.t.calls);
  assert.deepEqual(namedFlags(deliver!), pinned);
  assert.deepEqual([flagOf(deliver!, '--scope'), volume.state.volume?.n], [join('deliver-1', 'compile-scope.json'), 1], 'beside the scope and the left-out cases, which are passed as before');
  assert.deepEqual(NAMES.map((name) => JSON.parse(readFileSync(volume.state.open!, 'utf8'))[name]), pinned);
});

const withoutPlumb = (run: RunTool): Gates => ({ run, hub: 'http://127.0.0.1:9/mcp', plumb: '', token: 'synthetic-token-1234', plumbKey: '', jevKey: '' });

test('judge model: a written case passes the tree-only command check and the blind fidelity audit, Plumb is never asked, and every case says who judged', async () => {
  await world(1);
  const t = tools((tool, args) => {
    if (tool === 'cmd-verify-plumb.ts') return ok(JSON.stringify({ judge: 'tree-only', review_required_count: 2 }));
    if (tool === 'fidelity-brief.ts') { writeFileSync(join(args[args.indexOf('--out') + 1]!, '00.abcd1234.brief.json'), '{}'); return ok(); }
    return undefined;
  });
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'model' }, 'synthetic-model');
  assert.equal(state.judge, 'model');
  assert.equal('judge' in (await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model')), false, 'the default keeps the state as it was');
  const c = state.cases[0]!; c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true;
  await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
  const step = await next(state, '编写 00', withoutPlumb(t.run));
  assert.deepEqual(step.actions.map((a) => [a.label, a.subagent_type]), [['审计 00', 'case-fidelity:fidelity-auditor']]);
  const verify = t.calls.find((x) => x.tool === 'case-compile/cmd-verify-plumb.ts')!;
  assert.deepEqual(verify.args, ['--plans', join('cases', '00', 'plan'), '--run', 'plan-run', '--tree-only']);
  assert.equal(verify.stdin, undefined, 'no key is handed over');
  assert.deepEqual(t.calls.filter((x) => x.tool === 'case-compile/fidelity-plumb.ts' || x.tool.startsWith('plumb/')), []);
  await writeFile(join('cases', '00', 'audit', '00.abcd1234.verdict.json'), '{}');
  const done = await next(state, '审计 00', withoutPlumb(t.run));
  assert.deepEqual(done.ready, ['00']);
  const collected = await collect(state, 'plans');
  assert.equal(collected.reviewed!.length, 1);
  assert.match(collected.reviewed![0]!.notes[0]!, /^判断方式：这次按用户选定的方式不经 Plumb。命令验证只做了命令树的程序检查；场景保真由独立盲审（通用模型）判断，状态未确认/);
  assert.match(collected.reviewed![0]!.notes[1]!, /有 2 步命令树检查没有得出结论.*状态未知/);
});

test('judge model: a command the tree refuses goes back to the writer, and the judge note is written once however often the case is written', async () => {
  await world(1);
  let verified = 0;
  const t = tools((tool, args) => {
    if (tool === 'cmd-verify-plumb.ts') return ++verified === 1 ? gateErr('invalid_parameters', '参数无效：命令验证未通过（阻断 1 处）') : ok(JSON.stringify({ review_required_count: 0 }));
    if (tool === 'fidelity-brief.ts') { writeFileSync(join(args[args.indexOf('--out') + 1]!, '00.abcd1234.brief.json'), '{}'); writeFileSync(join(args[args.indexOf('--out') + 1]!, '00.abcd1234.verdict.json'), '{}'); return ok(); }
    return undefined;
  });
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'model' }, 'synthetic-model');
  const c = state.cases[0]!; c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true;
  await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
  const again = await next(state, '编写 00', withoutPlumb(t.run));
  assert.equal(again.actions[0]!.label, '编写 00');
  const note = t.calls.filter((x) => x.tool === 'case-compile/task-brief.ts').at(-1)!.args;
  assert.match(note[note.indexOf('--note') + 1]!, /Command verification failed:/);
  const done = await next(state, '编写 00', withoutPlumb(t.run));
  assert.deepEqual(done.ready, ['00'], 'a verdict already written for this brief is merged without another audit');
  assert.equal(c.review!.filter((line) => line.startsWith('判断方式：')).length, 1);
});

test('judge model: a plan the tree check looked at no command of says so in the case\'s notes, and the note is written once for a plan version however often the check runs again', async () => {
  await world(1);
  let said: Record<string, unknown> = { review_required_count: 0, steps_checked: 0, checked: 0 };
  const t = tools((tool, args) => {
    if (tool === 'cmd-verify-plumb.ts') return ok(JSON.stringify(said));
    if (tool === 'fidelity-brief.ts') { writeFileSync(join(args[args.indexOf('--out') + 1]!, '00.abcd1234.brief.json'), '{}'); return ok(); }
    return undefined;
  });
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'model' }, 'synthetic-model');
  const c = state.cases[0]!; c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true;
  await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
  const notes = () => c.review!.filter((line) => line.startsWith('命令验证：'));
  await next(state, '编写 00', withoutPlumb(t.run));
  assert.deepEqual(notes(), ['命令验证：第 1 版计划没有检查任何命令（计划标为跳过），命令树检查一步也没有做，这次不经 Plumb，状态未知；下一步由用户确认这条用例本来就不下发设备命令']);
  c.stage = 'writing';
  await next(state, '编写 00', withoutPlumb(t.run));
  assert.equal(notes().length, 1, 'the same plan version, checked again, adds nothing');

  // The next version has commands in no step: another reason, said as its own note.
  said = { review_required_count: 0, steps_checked: 0, checked: 1 };
  c.stage = 'writing'; c.attempts.write = 2;
  await next(state, '编写 00', withoutPlumb(t.run));
  assert.deepEqual(notes().slice(1), ['命令验证：第 2 版计划没有检查任何命令（计划里没有一步下发设备命令），命令树检查一步也没有做，这次不经 Plumb，状态未知；下一步由用户确认这条用例本来就不下发设备命令']);

  // A plan the tree did look at says nothing of the kind.
  said = { review_required_count: 0, steps_checked: 2, checked: 1 };
  c.stage = 'writing'; c.attempts.write = 3;
  await next(state, '编写 00', withoutPlumb(t.run));
  assert.equal(notes().length, 2);
});

test('judge model: the note about steps the tree could not settle is written once for a plan version, and again for the next one', async () => {
  await world(1);
  let steps = 2;
  const t = tools((tool, args) => {
    if (tool === 'cmd-verify-plumb.ts') return ok(JSON.stringify({ review_required_count: steps, steps_checked: 3, checked: 1 }));
    if (tool === 'fidelity-brief.ts') { writeFileSync(join(args[args.indexOf('--out') + 1]!, '00.abcd1234.brief.json'), '{}'); return ok(); }
    return undefined;
  });
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'model' }, 'synthetic-model');
  const c = state.cases[0]!; c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true;
  await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
  const notes = () => c.review!.filter((line) => /^命令验证：第 \d+ 版计划有 \d+ 步命令树检查没有得出结论/.test(line));
  for (let again = 0; again < 3; again++) { c.stage = 'writing'; await next(state, '编写 00', withoutPlumb(t.run)); }
  assert.equal(notes().length, 1, 'three passes of one plan version through the check: one note');
  assert.match(notes()[0]!, /^命令验证：第 1 版计划有 2 步命令树检查没有得出结论/);
  steps = 1; c.stage = 'writing'; c.attempts.write = 2;
  await next(state, '编写 00', withoutPlumb(t.run));
  assert.deepEqual(notes().map((line) => /^命令验证：第 (\d+) 版计划有 (\d+) 步/.exec(line)!.slice(1)), [['1', '2'], ['2', '1']]);
  assert.equal(c.review!.filter((line) => line.startsWith('判断方式：')).length, 1, 'and the judge note stays one');
});

// What the tree-only check and the blind audit say in a compile that Plumb does not judge, for a case written again after a device round.
const modelGates = (written: string[]) => (tool: string, args: string[]): ToolRun | undefined => {
  if (tool === 'cmd-verify-plumb.ts') return ok(JSON.stringify({ judge: 'tree-only', review_required_count: 0, steps_checked: 3, checked: 1 }));
  if (tool === 'fidelity-brief.ts') {
    const out = args[args.indexOf('--out') + 1]!;
    for (const k of written) { writeFileSync(join(out, `${k}.abcd1234.brief.json`), '{}'); writeFileSync(join(out, `${k}.abcd1234.verdict.json`), '{}'); }
    return ok();
  }
  return undefined;
};
// A call that asks Plumb: the plumb skill's own tools, the fidelity judgment, the command selection, and the command check without --tree-only.
const asksPlumb = (call: { tool: string; args: string[] }): boolean =>
  call.tool.startsWith('plumb/') || call.tool.endsWith('/fidelity-plumb.ts') || call.tool.endsWith('/cmd-select-plumb.ts') || (call.tool.endsWith('/cmd-verify-plumb.ts') && !call.args.includes('--tree-only'));

test('judge model: a device round is reworked without Plumb: the new plan run is opened without its address, what passed is carried untouched, and the case written again goes through the tree-only check and the blind audit alone', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }], { judge: 'model', more: modelGates(['01']) });
  const step = await rework(state, { ...OPENED, judge: 'model' }, 'returns-1', 'notes', withoutPlumb(t.run));
  assert.deepEqual([step.round, step.carried, step.reworked, step.actions.map((a) => a.label)], [2, ['00', '02'], ['01'], ['编写 01']]);
  const opened = t.calls.find((c) => c.tool === 'case-compile/open-compile.ts')!;
  assert.deepEqual(opened.args.slice(0, 4), ['--hub', 'http://127.0.0.1:9/mcp', '--judge', 'model']);
  assert.equal(opened.args.includes('--plumb'), false, 'no Plumb address is handed to the new run');
  assert.equal(opened.stdin, 'synthetic-token-1234\n%PLUMB_API_KEY%\n%JEV_API_KEY%\n', 'the Hub token, and the placeholder where each key would be: nothing is handed over that this compile does not use');
  assert.equal(state.judge, 'model', 'the new plan run is judged as the first was');
  assert.deepEqual(['00', '02'].map((k) => readFileSync(join('cases', k, 'ready', `${k}.json`), 'utf8')), ['{"plan":"00 carried"}', '{"plan":"02 carried"}']);
  await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"01 round 2"}');
  const written = await next(state, '编写 01', withoutPlumb(t.run));
  assert.deepEqual(written.ready, ['00', '01', '02'], 'the audit verdict of the brief is merged and the case is ready');
  const verify = t.calls.filter((c) => c.tool === 'case-compile/cmd-verify-plumb.ts');
  assert.deepEqual(verify.map((c) => [c.args, c.stdin]), [[['--plans', join('cases', '01', 'plan'), '--run', join('rework-2', 'plan-run'), '--tree-only'], undefined]], 'only the case written again is checked, against the new plan run, and no key is handed over');
  assert.deepEqual(t.calls.filter(asksPlumb), [], 'no tool that asks Plumb ran: no wake, no fidelity judgment, no command selection');
  const collected = await collect(state, 'plans-2');
  assert.deepEqual(['00', '01', '02'].map((k) => readFileSync(join('plans-2', `${k}.json`), 'utf8')), ['{"plan":"00 carried"}', '{"plan":"01 round 2"}', '{"plan":"02 carried"}']);
  assert.deepEqual(collected.reviewed!.map((row) => row.notes.some((note) => /^判断方式：这次按用户选定的方式不经 Plumb/.test(note))), [true], 'the case judged in this round says who judged');
});

test('judge model: a case that stops again leaves this compile through reopen, which opens the new plan run without Plumb, carries the others and judges the case written again as before', async () => {
  const { state, t } = await afterDevice(() => [], { judge: 'model', more: modelGates(['02']) });
  state.open = 'open-compile.json';
  const b = state.cases[1]!;
  b.stage = 'stopped'; b.attempts = { recompose: 1, write: 5 }; b.stopped = '脚本编写 5 次仍未通过：合成原因'; b.retried = OPEN.plan_run;
  const step = await reopen(state, { ...OPENED, judge: 'model' }, undefined, withoutPlumb(t.run));
  assert.match(step.message, /^新开脚本编写运行 run_01planplanplanplanplan01（reopen-1[\\/]open-compile\.json）：2 条就绪的计划已原样结转；retry 后又停下的 1 条不进这次编译（01）/);
  const opened = t.calls.find((c) => c.tool === 'case-compile/open-compile.ts')!;
  assert.deepEqual(opened.args.slice(0, 4), ['--hub', 'http://127.0.0.1:9/mcp', '--judge', 'model']);
  assert.equal(opened.args.includes('--plumb'), false);
  assert.equal(opened.args[opened.args.indexOf('--exclude') + 1], b.autoid, 'the case that stopped again stays out');
  assert.equal(opened.stdin, 'synthetic-token-1234\n%PLUMB_API_KEY%\n%JEV_API_KEY%\n');
  assert.deepEqual([state.judge, state.cases.map((c) => c.stage)], ['model', ['ready', 'excluded', 'ready']]);
  assert.deepEqual(t.calls.filter(asksPlumb), []);
  // A plan that the carry does not take is written again in the new run and goes through the same gates, still without Plumb.
  state.cases[2]!.stage = 'writing';
  await writeFile(join('cases', '02', 'plan', '02.json'), '{"plan":"02 again"}');
  const again = await next(state, '编写 02', withoutPlumb(t.run));
  assert.deepEqual(again.ready, ['00', '02']);
  assert.deepEqual(t.calls.filter((c) => c.tool === 'case-compile/cmd-verify-plumb.ts').map((c) => c.args.at(-1)), ['--tree-only']);
  assert.deepEqual(t.calls.filter(asksPlumb), []);
});

test('the command line asks for the Plumb address and key only when Plumb is the judge of this compile', async () => {
  await world(1);
  const t = tools(() => undefined);
  const said = async (argv: string[], stdin: string[]) => {
    const out: string[] = []; const err: string[] = []; const write = process.stdout.write; const writeErr = process.stderr.write;
    process.stdout.write = ((text: string) => { out.push(text); return true; }) as typeof process.stdout.write;
    process.stderr.write = ((text: string) => { err.push(text); return true; }) as typeof process.stderr.write;
    try { return { code: await main(argv, async () => stdin, t.run), out: out.join(''), err: err.join('') }; } finally { process.stdout.write = write; process.stderr.write = writeErr; }
  };
  const save = async (file: string, open: Record<string, unknown>) => { const state = await initState('recompose-run', 'plan-run', open, 'synthetic-model'); state.cases[0]!.stage = 'recomposing'; state.cases[0]!.action = { label: '重组 00', subagent_type: 'x', description: 'y' }; writeFileSync(file, JSON.stringify(state)); };
  await save('plumb.json', OPEN); await save('model.json', { ...OPEN, judge: 'model' });
  const refused = await said(['resume', '--state', 'plumb.json', '--hub', 'http://127.0.0.1:9/mcp'], ['synthetic-token-1234']);
  // Decision 266 and M6-open: missing judge inputs are now a configuration failure.
  assert.equal(refused.code, 78);
  const noKey = await said(['resume', '--state', 'plumb.json', '--hub', 'http://127.0.0.1:9/mcp', '--plumb', 'https://127.0.0.1:9'], ['synthetic-token-1234']);
  assert.equal(noKey.code, 78); assert.match(noKey.err, /Plumb 模型未配置（缺密钥 PLUMB_API_KEY）/);
  const unexpanded = await said(['resume', '--state', 'plumb.json', '--hub', 'http://127.0.0.1:9/mcp', '--plumb', 'https://127.0.0.1:9'], ['synthetic-token-1234', '%PLUMB_API_KEY%', 'synthetic-jev-key']);
  assert.equal(unexpanded.code, 78); assert.match(unexpanded.err, /Plumb 模型未配置（缺密钥 PLUMB_API_KEY）/); assert.doesNotMatch(unexpanded.err, /标准输入要三行/);
  const blank = await said(['resume', '--state', 'plumb.json', '--hub', 'http://127.0.0.1:9/mcp', '--plumb', 'https://127.0.0.1:9'], ['synthetic-token-1234', '', 'synthetic-jev-key']);
  assert.equal(blank.code, 78); assert.match(blank.err, /Plumb 模型未配置（缺密钥 PLUMB_API_KEY）/);
  const allowed = await said(['resume', '--state', 'model.json', '--hub', 'http://127.0.0.1:9/mcp'], ['synthetic-token-1234']);
  assert.equal(allowed.code, 0, allowed.out);
});

test('judge model: a client that does not know %PLUMB_URL% and %PLUMB_API_KEY% leaves them in the loop\'s commands, and resume and next neither need nor hand them to any tool', async () => {
  await world(2);
  const t = tools((tool, args) => {
    if (tool === 'cmd-verify-plumb.ts') return ok(JSON.stringify({ judge: 'tree-only', review_required_count: 0 }));
    if (tool === 'fidelity-brief.ts') { writeFileSync(join(args[args.indexOf('--out') + 1]!, 'x.abcd1234.brief.json'), '{}'); return ok(); }
    return undefined;
  });
  const said = async (argv: string[], stdin: string[]) => {
    const out: string[] = []; const write = process.stdout.write;
    process.stdout.write = ((text: string) => { out.push(text); return true; }) as typeof process.stdout.write;
    try { return { code: await main(argv, async () => stdin, t.run), out: out.join('') }; } finally { process.stdout.write = write; }
  };
  // Case 00 has just been written; case 01 is waiting, so that resume goes through the same gates as next does.
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'model' }, 'synthetic-model');
  for (const c of state.cases) {
    c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true;
    await mkdir(join('cases', c.k, 'plan'), { recursive: true }); await writeFile(join('cases', c.k, 'plan', `${c.plan.index}.json`), '{}');
  }
  state.cases[0]!.action = { label: '编写 00', subagent_type: 'case-compile:compile-writer', description: '合成任务' };
  state.cases[1]!.pending = '合成：上一次没有做完，等着再看';
  writeFileSync('model.json', JSON.stringify(state));
  const loop = ['--hub', 'http://127.0.0.1:9/mcp', '--plumb', '%PLUMB_URL%'], stdin = ['synthetic-token-1234', '%PLUMB_API_KEY%'];
  const labels = (out: string) => (JSON.parse(out) as { actions: Array<{ label: string }> }).actions.map((a) => a.label);
  const resumed = await said(['resume', '--state', 'model.json', ...loop], stdin);
  assert.equal(resumed.code, 0, resumed.out);
  assert.deepEqual(labels(resumed.out), ['编写 00', '审计 01'], 'the waiting case went through the tree-only check and on to the blind audit');
  const nexted = await said(['next', '--state', 'model.json', '--finished', '编写 00', ...loop], stdin);
  assert.equal(nexted.code, 0, nexted.out);
  assert.deepEqual(labels(nexted.out), ['审计 00']);
  const verifies = t.calls.filter((call) => call.tool === 'case-compile/cmd-verify-plumb.ts');
  assert.equal(verifies.length, 2, 'both cases were checked');
  for (const verify of verifies) {
    assert.equal(verify.args.at(-1), '--tree-only');
    assert.equal(verify.args.includes('--base-url'), false);
    assert.equal(verify.stdin, undefined, 'no key is handed over');
  }
  assert.deepEqual(t.calls.filter((call) => call.tool.startsWith('plumb/') || call.tool === 'case-compile/fidelity-plumb.ts' || call.tool === 'case-compile/cmd-select-plumb.ts'), [], 'no Plumb tool is called');
  assert.deepEqual(t.calls.filter((call) => [...call.args, call.stdin ?? ''].some((text) => text.includes('%PLUMB_'))), [], 'neither unexpanded name reaches any tool');
});

// ---- Jev as the judge the user chose: the two gates run with --judge jev and the Jev key, nothing is woken, and every Jev answer only advises ----

const jevGates = (run: RunTool, now?: () => number): Gates => ({ run, hub: 'http://127.0.0.1:9/mcp', plumb: '', token: 'synthetic-token-1234', plumbKey: '%PLUMB_API_KEY%', jevKey: 'synthetic-jev-key', ...(now ? { now } : {}) });
// The pipeline's clock in the Jev tests: it stands where the test puts it and moves only when the test says so.
function clockAt(start = Date.UTC(2026, 10, 23, 4, 0, 0)) {
  let at = start;
  return Object.assign(() => at, { tick: (ms: number) => { at += ms; } });
}
// A local time to the second, written the way the pipeline writes it in a waiting reason.
const localSecondOf = (ms: number): string => { const d = new Date(ms), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
const callsOf = (calls: Array<{ tool: string; args: string[]; stdin?: string }>, tool: string) => calls.filter((c) => c.tool === `case-compile/${tool}`);

test('judge jev: a written case runs the command check and the fidelity audit with the Jev judge and key, wakes nothing, says once who judged, and its verdict goes to the blind audit', async () => {
  await world(1);
  const jevVerdict = JSON.stringify({ steps: [{ n: 'a2', verdict: 'changed', step_indices: [1], rationale: '合成：Jev 判保持，不自动放行', model_judgment: { choice: '保持', confidence: 0.93, gate: { action: 'review', reason: 'source=uncalibrated' } } }] });
  let ready = false;
  const t = tools((tool) => {
    if (tool === 'cmd-verify-plumb.ts') return ok(JSON.stringify({ judge: 'jev', review_required_count: 3, blocked_count: 0 }));
    if (tool === 'fidelity-apply.ts') return ok(JSON.stringify(ready ? { ready: true, merged: [], attention: [], skipped: [] } : { ready: false, merged: [], attention: [{ file: '00.json', state: '未确认', message: '审计判作者步骤 a2 的场景被改了：合成理由' }], skipped: [] }));
    return undefined;
  });
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
  assert.equal(state.judge, 'jev');
  const c = state.cases[0]!; c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true;
  const audit = join('cases', '00', 'audit');
  await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
  // The files the fidelity tool writes are there beforehand: the tool itself is scripted.
  await mkdir(audit, { recursive: true }); await writeFile(join(audit, '00.aaaa1111.brief.json'), '{}'); await writeFile(join(audit, '00.aaaa1111.verdict.json'), jevVerdict);
  const step = await next(state, '编写 00', jevGates(t.run));
  const [verify] = callsOf(t.calls, 'cmd-verify-plumb.ts'), [fidelity] = callsOf(t.calls, 'fidelity-plumb.ts');
  assert.deepEqual(verify!.args, ['--plans', join('cases', '00', 'plan'), '--run', 'plan-run', '--audit-out', join(audit, 'jev-commands.jsonl'), '--judge', 'jev', '--key-stdin']);
  assert.deepEqual(fidelity!.args, ['--run', 'plan-run', '--plans', join('cases', '00', 'plan'), '--briefs', audit, '--judge', 'jev', '--key-stdin']);
  assert.deepEqual([verify!.stdin, fidelity!.stdin], ['synthetic-jev-key\n', 'synthetic-jev-key\n'], 'the Jev key alone, on the first line; no Plumb address or key reaches a tool');
  assert.deepEqual(t.calls.filter((x) => x.tool.startsWith('plumb/') || x.args.includes('--base-url')), [], 'no wake and no Plumb address');
  assert.deepEqual(step.actions.map((a) => [a.label, a.subagent_type]), [['审计 00', 'case-fidelity:fidelity-auditor']], 'what Jev said releases nothing: a second opinion is asked for');
  assert.deepEqual(readdirSync(audit).sort(), ['00.aaaa1111.brief.json', '00.aaaa1111.jev-review.json'], 'the Jev judgment is kept beside the brief under its own name');
  assert.equal(c.review!.length, 3);
  assert.match(c.review![0]!, /^判断方式：这次按用户选定的方式由 Jev（TypeSafe 的线上判断服务）判断命令验证和场景保真，这条用例的测试用例步骤、写出的命令和手册片段发给 TypeSafe（从第一次问 Jev 起）；Jev 的回答是模型的判断，未经确认，一律只作参考，不放行也不拒绝/);
  assert.match(c.review![1]!, /^命令验证：第 1 版计划有 3 步命令由 Jev 判断，一律只作参考，报告里每一步标需人工复核并带 Jev 给的概率；命令树检查未通过的已经挡住$/);
  assert.match(c.review![2]!, /^场景保真：第 1 版计划的 Jev 判断（未确认）一律只作参考，逐条交独立盲审；本次无人值守，由独立盲审给出结论（Jev 的原判断保存在 cases[\\/]00[\\/]audit[\\/][^）]+\.jev-review\.json）$/);
  assert.ok(c.review!.every((line) => !/Plumb 拿不准/.test(line)), 'no text says Plumb was unsure');
  await writeFile(join(audit, '00.aaaa1111.verdict.json'), JSON.stringify({ steps: [{ n: 'a2', verdict: 'preserved', step_indices: [1], rationale: '合成：盲审判保住' }] }));
  ready = true;
  assert.deepEqual((await next(state, '审计 00', jevGates(t.run))).ready, ['00']);
  const collected = await collect(state, 'plans-jev');
  assert.deepEqual(collected.reviewed?.map((r) => [r.autoid, r.notes.length]), [[c.autoid, 3]], 'collect hands the notes to the final report');
});

test('judge jev: the notes about who judged are written once however often a case is written, and the command note once for each plan version', async () => {
  await world(1);
  let steps = 2;
  const t = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? ok(JSON.stringify({ judge: 'jev', review_required_count: steps })) : undefined));
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
  const c = state.cases[0]!; c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true;
  await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
  for (let again = 0; again < 3; again++) { c.stage = 'writing'; await next(state, '编写 00', jevGates(t.run)); }
  assert.equal(c.review!.filter((line) => line.startsWith('判断方式：')).length, 1);
  assert.equal(c.review!.filter((line) => /^命令验证：第 1 版计划有 2 步命令由 Jev 判断/.test(line)).length, 1);
  steps = 1; c.stage = 'writing'; c.attempts.write = 2;
  await next(state, '编写 00', jevGates(t.run));
  assert.deepEqual(c.review!.filter((line) => line.startsWith('命令验证：')).map((line) => /^命令验证：第 (\d+) 版计划有 (\d+) 步/.exec(line)!.slice(1)), [['1', '2'], ['2', '1']]);
  assert.equal(c.review!.filter((line) => line.startsWith('判断方式：')).length, 1);
});

test('judge jev: a gate Jev cannot serve waits without an attempt and without a wake, and a refused key stops the case under its sentence and goes back to its gates on retry', async () => {
  await world(2);
  const time = clockAt();
  let service: 'down' | 'refused' | 'up' = 'down';
  const refusal = '无权限：Jev 拒绝了密钥（HTTP 401）。请使用者向管理员重新领取 Jev 密钥，保存为客户端密钥 JEV_API_KEY，再启动 compile-flow；计划不用改。';
  const t = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? (service === 'down' ? gateErr('temporarily_unavailable', '暂时不可用：Jev 暂时不可用（HTTP 503）。稍后再启动 compile-flow 重试；计划不用改。') : service === 'refused' ? gateErr('jev_key_refused', refusal) : ok(JSON.stringify({ judge: 'jev', review_required_count: 1 }))) : undefined));
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
  for (const [i, c] of state.cases.entries()) { c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true; await mkdir(join('cases', c.k, 'plan'), { recursive: true }); await writeFile(join('cases', c.k, 'plan', `0${i}.json`), '{}'); }
  const first = await next(state, '编写 00', jevGates(t.run, time));
  assert.deepEqual(t.calls.map((x) => x.tool.split('/')[1]), ['check-plan.ts', 'cmd-verify-plumb.ts'], 'one try, no wake and no second try');
  assert.deepEqual([first.waiting?.map((w) => w.label), state.cases[0]!.attempts.write, state.cases[0]!.stage], [['编写 00'], 1, 'writing']);
  assert.match(first.waiting![0]!.reason, /^命令验证暂时做不了：暂时不可用：Jev 暂时不可用（HTTP 503）/);

  service = 'refused';
  time.tick(JEV_ASK_SPACING_MS);
  const stopped = await next(state, '编写 01', jevGates(t.run, time));
  const [zero, one] = state.cases;
  assert.deepEqual([zero!.stage, one!.stage], ['stopped', 'stopped'], 'the waiting case tried again with the same key and was refused too');
  assert.match(one!.stopped!, new RegExp('^Jev 没有接受密钥，计划没有改：命令验证：' + refusal.slice(0, 20)));
  assert.deepEqual([one!.attempts.write, stopped.actions.length], [1, 0], 'no attempt was spent and no writer was started');

  service = 'up';
  const retried = await retry(state, '00', '模型决定：密钥已换', { run: t.run });
  assert.deepEqual([state.cases[0]!.stage, retried.actions.length, retried.waiting?.map((w) => w.label)], ['writing', 0, ['编写 00']], 'back to its gates, not to a writer');
  assert.equal(state.cases[0]!.attempts.write, 1);
  const resumed = await resume(state, jevGates(t.run, time));
  assert.deepEqual(resumed.ready, ['00']);
  assert.deepEqual(t.calls.filter((x) => x.tool.startsWith('plumb/')), [], 'Plumb was never woken');
});

// ---- Jev bills each request: a case it leaves unanswered is asked again only so often, and not too soon ----

const SILENT = '暂时不可用：Jev 暂时不可用（timeout）：Jev 请求超时（30000 毫秒）；服务可能已经处理并计费。没有重发这个请求；请先确认是否要再问一次。稍后再启动 compile-flow 重试；计划不用改。';
const SILENCE_STOP = '暂时不可用：Jev 连续 5 次没有给出答复（Jev 请求超时（30000 毫秒）；服务可能已经处理并计费）。稍后对这条用例执行 retry（每次脚本编写运行里只能执行一次），或者换一种判断方式重新开编译。';
const caseOfPlans = (args: string[]) => /cases[\\/](\d\d)[\\/]plan/.exec(args[args.indexOf('--plans') + 1] ?? '')?.[1] ?? '';
async function writingCases(state: PipelineState) {
  for (const [i, c] of state.cases.entries()) { c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true; await mkdir(join('cases', c.k, 'plan'), { recursive: true }); await writeFile(join('cases', c.k, 'plan', `0${i}.json`), '{}'); }
}
const asksOf = (calls: Array<{ tool: string; args: string[] }>, tool: string, k: string) => calls.filter((x) => x.tool === `case-compile/${tool}` && caseOfPlans(x.args) === k).length;
// What the waiting reason says at the end: which ask this was, until when the case is left alone, and when it stops.
const said = (n: number, notBefore: number) => `（Jev 连续第 ${n} 次没有答复；${localSecondOf(notBefore)} 之前不再问；满 5 次这条用例停下）`;

test('judge jev: after an unanswered ask a case is not asked again for a minute, whoever asks; an early pass neither asks nor counts, a pass after the minute asks, and the reason says until when', async () => {
  await world(3);
  const time = clockAt(), began = time();
  const t = tools((tool, args) => (tool === 'cmd-verify-plumb.ts' && caseOfPlans(args) === '00' ? gateErr('temporarily_unavailable', SILENT) : undefined));
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
  await writingCases(state);
  const [zero] = state.cases as [CaseState, CaseState, CaseState];
  const g = () => jevGates(t.run, time);
  const asks = () => asksOf(t.calls, 'cmd-verify-plumb.ts', '00');

  const first = await next(state, '编写 00', g());
  assert.deepEqual([zero.jev_unanswered, zero.jev_not_before, asks()], [1, began + JEV_ASK_SPACING_MS, 1]);
  assert.ok(first.waiting![0]!.reason.endsWith(said(1, began + JEV_ASK_SPACING_MS)), first.waiting![0]!.reason);
  assert.match(first.waiting![0]!.reason, /；\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} 之前不再问；/);

  // The gates of the other cases finish inside the minute, one after the other: each is a pass of the waiting case, and none asks.
  time.tick(10_000);
  assert.deepEqual((await next(state, '编写 01', g())).ready, ['01']);
  time.tick(10_000);
  assert.deepEqual((await next(state, '编写 02', g())).ready, ['01', '02']);
  assert.deepEqual([zero.jev_unanswered, zero.jev_not_before, asks()], [1, began + JEV_ASK_SPACING_MS, 1], 'two early passes: no ask and no count');
  assert.ok(zero.pending!.endsWith(said(1, began + JEV_ASK_SPACING_MS)), 'the reason is as it was');

  // The last millisecond before the minute is up: a resume does not ask either, and the case is still listed as waiting.
  assert.equal(JEV_ASK_SPACING_MS, 60_000);
  time.tick(59_999 - 20_000);
  assert.equal(time() - began, 59_999);
  const early = await resume(state, g());
  assert.deepEqual([zero.jev_unanswered, asks(), early.waiting?.map((w) => w.label), zero.stage], [1, 1, ['编写 00'], 'writing']);
  assert.ok(early.waiting![0]!.reason.endsWith(said(1, began + JEV_ASK_SPACING_MS)));

  // The minute is up: the case is asked, and the next minute is counted from this ask.
  time.tick(1);
  const due = await resume(state, g());
  assert.deepEqual([zero.jev_unanswered, zero.jev_not_before, asks()], [2, began + 2 * JEV_ASK_SPACING_MS, 2]);
  assert.ok(due.waiting![0]!.reason.endsWith(said(2, began + 2 * JEV_ASK_SPACING_MS)), due.waiting![0]!.reason);
  await resume(state, g());
  assert.deepEqual([zero.jev_unanswered, asks()], [2, 2], 'straight after an ask the case is left alone again');
});

test('judge jev: a case Jev leaves unanswered is asked again until the fifth time in a row, a minute apart, then it stops under a sentence in the call-error form with the last reason, spends no attempt and leaves the other cases going', async () => {
  await world(2);
  const time = clockAt(), began = time();
  const t = tools((tool, args) => (tool === 'cmd-verify-plumb.ts' && caseOfPlans(args) === '00' ? gateErr('temporarily_unavailable', SILENT) : undefined));
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
  await writingCases(state);
  const [zero, one] = state.cases as [CaseState, CaseState];
  const g = () => jevGates(t.run, time);
  const asks = () => asksOf(t.calls, 'cmd-verify-plumb.ts', '00');

  const first = await next(state, '编写 00', g());
  assert.deepEqual([zero.jev_unanswered, asks(), zero.stage, first.waiting?.map((w) => w.label)], [1, 1, 'writing', ['编写 00']]);
  assert.match(first.waiting![0]!.reason, /^命令验证暂时做不了：暂时不可用：Jev 暂时不可用（timeout）/);
  assert.ok(first.waiting![0]!.reason.endsWith(said(1, began + JEV_ASK_SPACING_MS)));

  // The gate of another case is a later ask of the waiting one too, once the minute has passed.
  time.tick(JEV_ASK_SPACING_MS);
  const second = await next(state, '编写 01', g());
  assert.deepEqual([second.ready, zero.jev_unanswered, asks(), one.jev_unanswered], [['01'], 2, 2, undefined], 'the other case went on to its audit and is ready');
  for (const n of [3, 4]) {
    time.tick(JEV_ASK_SPACING_MS);
    const step = await resume(state, g());
    assert.deepEqual([zero.jev_unanswered, asks(), zero.stage, step.waiting?.map((w) => w.label), step.stopped], [n, n, 'writing', ['编写 00'], []]);
    assert.ok(step.waiting![0]!.reason.endsWith(said(n, time() + JEV_ASK_SPACING_MS)));
  }

  time.tick(JEV_ASK_SPACING_MS);
  const last = await resume(state, g());
  assert.equal(JEV_UNANSWERED_LIMIT, 5);
  assert.deepEqual([zero.stage, zero.stopped, zero.pending, zero.jev_not_before, asks()], ['stopped', SILENCE_STOP, undefined, undefined, 5]);
  assert.equal(time() - began, 4 * JEV_ASK_SPACING_MS, 'five unanswered asks span four minutes');
  assert.match(zero.stopped!, /^(参数无效|无权限|暂时不可用)：[^。]+。[^。]+。$/, 'the call-error form: the word, the fact, the next step');
  assert.deepEqual([last.stopped, last.waiting, last.ready, last.all_done], [[{ label: `00 ${zero.autoid}`, reason: SILENCE_STOP }], undefined, ['01'], true]);
  assert.deepEqual([zero.attempts.write, one.stage, one.attempts.write], [1, 'ready', 1], 'no attempt was spent, and the other case is where it was');

  // Nothing asks Jev about it any more, and no wake or Plumb address is involved.
  time.tick(JEV_ASK_SPACING_MS);
  await resume(state, g());
  assert.equal(asks(), 5);
  assert.deepEqual(t.calls.filter((x) => x.tool.startsWith('plumb/') || x.args.includes('--base-url')), []);
});

test('judge jev: a case stopped for Jev\'s silence goes back to its gates on retry, with its plan as it was, the count started over and no minute to wait, and one more silence costs five more asks', async () => {
  await world(1);
  const time = clockAt();
  let silent = true;
  const t = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? (silent ? gateErr('temporarily_unavailable', SILENT) : ok(JSON.stringify({ judge: 'jev', review_required_count: 1 }))) : undefined));
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
  await writingCases(state);
  const c = state.cases[0]!, planFile = join('cases', '00', 'plan', '00.json');
  await writeFile(planFile, '{"plan":"as the writer left it"}');
  const g = () => jevGates(t.run, time);
  await next(state, '编写 00', g());
  for (let n = 0; n < 4; n++) { time.tick(JEV_ASK_SPACING_MS); await resume(state, g()); }
  assert.equal(c.stage, 'stopped');

  silent = false;
  const retried = await retry(state, '00', '模型决定：Jev 恢复了，重做命令核验和场景保真审计', { run: t.run });
  assert.deepEqual([c.stage, c.attempts.write, c.jev_unanswered, c.jev_not_before, c.stopped, c.carry, c.retried, retried.actions.length, retried.waiting?.map((w) => w.label)], ['writing', 1, undefined, undefined, undefined, undefined, state.plan_run, 0, ['编写 00']], 'back to its gates, not to a writer');
  assert.equal(readFileSync(planFile, 'utf8'), '{"plan":"as the writer left it"}', 'the plan was not touched');
  assert.deepEqual((await resume(state, g())).ready, ['00'], 'asked at once: the retry is the decision to ask');

  // A second silence in the same plan run is five more asks, and then the case stays stopped: a case is retried once per plan run.
  await world(1);
  silent = true;
  const second = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
  await writingCases(second);
  await next(second, '编写 00', g());
  for (let n = 0; n < 4; n++) { time.tick(JEV_ASK_SPACING_MS); await resume(second, g()); }
  assert.equal(second.cases[0]!.stage, 'stopped');
  silent = false;
  await retry(second, '00', '模型决定：再试一次', { run: t.run });
  silent = true;
  for (let n = 0; n < 5; n++) { await resume(second, g()); time.tick(JEV_ASK_SPACING_MS); }
  assert.equal(second.cases[0]!.stage, 'stopped');
  assert.match(second.cases[0]!.stopped!, /^暂时不可用：Jev 连续 5 次没有给出答复/);
  await assert.rejects(retry(second, '00', '模型决定：第三次', { run: t.run }), /retry 过一次又停下，不再 retry/);
});

test('judge jev: any end of a pass of the gates but an unanswered one starts the count over, and the command check answering alone does not', async () => {
  // An answer in full: four silences, then both gates answer.
  await world(1);
  const time = clockAt();
  let silences = 4;
  const t = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? (silences-- > 0 ? gateErr('temporarily_unavailable', SILENT) : ok(JSON.stringify({ judge: 'jev', review_required_count: 1 }))) : undefined));
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
  await writingCases(state);
  const c = state.cases[0]!;
  await next(state, '编写 00', jevGates(t.run, time));
  for (let n = 0; n < 3; n++) { time.tick(JEV_ASK_SPACING_MS); await resume(state, jevGates(t.run, time)); }
  assert.deepEqual([c.jev_unanswered, c.stage], [4, 'writing']);
  time.tick(JEV_ASK_SPACING_MS);
  assert.deepEqual([(await resume(state, jevGates(t.run, time))).ready, c.jev_unanswered, c.jev_not_before], [['00'], undefined, undefined], 'answered: the case is ready and keeps no count and no minute to wait');

  // A refusal is an answer too: the plan goes back to its writer, and the next plan is asked from the first time again.
  await world(1);
  let mode: 'silent' | 'refused' = 'silent';
  const u = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? (mode === 'silent' ? gateErr('temporarily_unavailable', SILENT) : gateErr('invalid_parameters', '参数无效：Jev 命令验证未通过（阻断 1 处）：合成命令树核对未通过')) : undefined));
  const sent = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
  await writingCases(sent);
  const d = sent.cases[0]!;
  await next(sent, '编写 00', jevGates(u.run, time));
  for (let n = 0; n < 3; n++) { time.tick(JEV_ASK_SPACING_MS); await resume(sent, jevGates(u.run, time)); }
  assert.equal(d.jev_unanswered, 4);
  mode = 'refused';
  time.tick(JEV_ASK_SPACING_MS);
  const back = await resume(sent, jevGates(u.run, time));
  assert.deepEqual([back.actions.map((a) => a.label), d.jev_unanswered, d.jev_not_before, d.attempts.write, d.stage], [['编写 00'], undefined, undefined, 2, 'writing']);
  mode = 'silent';
  await next(sent, '编写 00', jevGates(u.run, time));
  for (let n = 0; n < 3; n++) { time.tick(JEV_ASK_SPACING_MS); await resume(sent, jevGates(u.run, time)); }
  assert.deepEqual([d.jev_unanswered, d.stage], [4, 'writing'], 'four silences of the new plan are not five in a row');
  time.tick(JEV_ASK_SPACING_MS);
  await resume(sent, jevGates(u.run, time));
  assert.deepEqual([d.stage, d.stopped!.startsWith('暂时不可用：Jev 连续 5 次')], ['stopped', true]);

  // The command check answering is not the pass answering: a case whose audit Jev never answers asks the commands again each time, and stops at the fifth.
  await world(1);
  const v = tools((tool) => (tool === 'fidelity-plumb.ts' ? gateErr('temporarily_unavailable', SILENT) : tool === 'cmd-verify-plumb.ts' ? ok(JSON.stringify({ judge: 'jev', review_required_count: 1 })) : undefined));
  const half = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
  await writingCases(half);
  const e = half.cases[0]!;
  await next(half, '编写 00', jevGates(v.run, time));
  for (let n = 0; n < 3; n++) { time.tick(JEV_ASK_SPACING_MS); await resume(half, jevGates(v.run, time)); }
  assert.deepEqual([e.jev_unanswered, e.stage, asksOf(v.calls, 'cmd-verify-plumb.ts', '00')], [4, 'writing', 4]);
  time.tick(JEV_ASK_SPACING_MS);
  assert.equal((await resume(half, jevGates(v.run, time))).waiting, undefined, 'the fifth pass ends it');
  assert.deepEqual([e.stage, e.stopped, asksOf(v.calls, 'cmd-verify-plumb.ts', '00'), asksOf(v.calls, 'fidelity-plumb.ts', '00')], ['stopped', SILENCE_STOP, 5, 5]);
});

test('judge plumb: waiting for Plumb is neither capped nor spaced: a gate it cannot serve is asked again at every pass, with a wake each time, whatever the clock says, and never stops the case', async () => {
  await world(1);
  const t = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? gateErr('temporarily_unavailable', '暂时不可用：Plumb 网关拒绝（503 backend_down）') : undefined));
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  await writingCases(state);
  const c = state.cases[0]!, still = clockAt();
  const g = () => ({ ...gates(t.run), now: still });
  await next(state, '编写 00', g());
  for (let n = 0; n < 11; n++) await resume(state, g());
  const step = await resume(state, g());
  assert.deepEqual([c.stage, c.jev_unanswered, c.jev_not_before, c.attempts.write, step.stopped, step.waiting?.map((w) => w.label)], ['writing', undefined, undefined, 1, [], ['编写 00']]);
  assert.equal(step.waiting![0]!.reason, '命令验证暂时做不了：暂时不可用：Plumb 网关拒绝（503 backend_down）', 'the reason says nothing of a count or a time');
  assert.equal(asksOf(t.calls, 'cmd-verify-plumb.ts', '00'), 2 * 13, 'asked, woken and asked again, thirteen times with the clock standing still: no cap, no spacing');
  assert.equal(t.calls.filter((x) => x.tool === 'plumb/plumb.ts').length, 13);
});

test('judge plumb: a call Plumb refuses stops the case at the first answer by the exit class of the tool, not by its words, and a retry takes it back to its gates with its plan as it was', async () => {
  await world(2);
  let service: 'refused' | 'up' = 'refused';
  const refusal = '无权限：Authentication failed (key_expired)。请确认网关状态或调整请求大小后重试。';
  const t = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? (service === 'refused' ? { code: 77, stdout: '', stderr: refusal } : ok(JSON.stringify({ judge: 'plumb' }))) : undefined));
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  await writingCases(state);
  const stopped = await next(state, '编写 00', gates(t.run));
  const [zero, one] = state.cases;
  assert.deepEqual(t.calls.map((x) => x.tool.split('/')[1]), ['check-plan.ts', 'cmd-verify-plumb.ts'], 'one try, no wake and no second try');
  assert.deepEqual([zero!.stage, zero!.attempts.write, stopped.actions.length], ['stopped', 1, 0], 'no attempt was spent and no writer was started');
  assert.equal(zero!.stopped, 'Plumb 没有接受这次调用，计划没有改：命令验证：无权限：Authentication failed (key_expired)', 'what the service said, without the next steps of its line');
  // the same words under the exit class of an ordinary failure are a fault of the plan, which the writer can mend
  const ordinary = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? bad(refusal) : undefined));
  const mended = await next(state, '编写 01', gates(ordinary.run));
  assert.deepEqual([one!.stage, one!.attempts.write, mended.actions.map((action) => action.label)], ['writing', 2, ['编写 01']]);
  service = 'up';
  const retried = await retry(state, '00', '模型决定：密钥已换', { run: t.run });
  assert.deepEqual([zero!.stage, retried.actions.length, zero!.attempts.write], ['writing', 0, 1], 'back to its gates, not to a writer');
  const resumed = await resume(state, gates(t.run));
  assert.ok(resumed.ready.includes('00'), 'the next pass runs its gates again and the plan goes through');
});

test('judge jev: a device round, a reopen and a delivery volume open the next plan run as a Jev compile again, with the Jev key and no Plumb address, and the case written again goes through the Jev gates', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }], { judge: 'jev', more: (tool) => (tool === 'cmd-verify-plumb.ts' ? ok(JSON.stringify({ judge: 'jev', review_required_count: 1 })) : undefined) });
  // An open file that says another judge is not the file of this compile.
  await assert.rejects(rework(state, OPENED, 'returns-1', 'notes', jevGates(t.run)), /--open 记的判断方式是 plumb，这次编译的状态文件里是 jev/);
  const step = await rework(state, { ...OPENED, judge: 'jev' }, 'returns-1', 'notes', jevGates(t.run));
  assert.deepEqual([step.round, step.carried, step.reworked, step.actions.map((a) => a.label)], [2, ['00', '02'], ['01'], ['编写 01']]);
  const opened = callsOf(t.calls, 'open-compile.ts')[0]!;
  assert.deepEqual(opened.args.slice(0, 4), ['--hub', 'http://127.0.0.1:9/mcp', '--judge', 'jev']);
  assert.equal(opened.args.includes('--plumb'), false);
  assert.equal(opened.stdin, 'synthetic-token-1234\n%PLUMB_API_KEY%\nsynthetic-jev-key\n', 'three lines, always, read by position');
  assert.equal(state.judge, 'jev');
  assert.equal(JSON.parse(readFileSync(join('rework-2', 'open-compile.json'), 'utf8')).judge, 'jev', 'the new record says who judges');
  await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"01 round 2"}');
  await next(state, '编写 01', jevGates(t.run));
  assert.deepEqual(callsOf(t.calls, 'cmd-verify-plumb.ts').map((c) => [c.args.at(-3), c.args.at(-2), c.args.at(-1), c.stdin]), [['--judge', 'jev', '--key-stdin', 'synthetic-jev-key\n']]);

  // A case that stops again leaves through reopen, which keeps the judge too.
  const second = await afterDevice(() => [], { judge: 'jev', more: (tool) => (tool === 'cmd-verify-plumb.ts' ? ok(JSON.stringify({ judge: 'jev', review_required_count: 0 })) : undefined) });
  second.state.open = 'open-compile.json';
  const b = second.state.cases[1]!;
  b.stage = 'stopped'; b.attempts = { recompose: 1, write: 5 }; b.stopped = '脚本编写 5 次仍未通过：合成原因'; b.retried = OPEN.plan_run;
  await reopen(second.state, { ...OPENED, judge: 'jev' }, undefined, jevGates(second.t.run));
  const reopened = callsOf(second.t.calls, 'open-compile.ts')[0]!;
  assert.deepEqual(reopened.args.slice(0, 4), ['--hub', 'http://127.0.0.1:9/mcp', '--judge', 'jev']);
  assert.equal(second.state.judge, 'jev');
});

test('judge jev: the command line needs the Jev key on the third line, a placeholder the client did not expand is no key, and Plumb\'s address and key are not asked for', async () => {
  await world(1);
  const t = tools(() => undefined);
  const said = async (argv: string[], stdin: string[]) => {
    const out: string[] = []; const err: string[] = []; const write = process.stdout.write; const writeErr = process.stderr.write;
    process.stdout.write = ((text: string) => { out.push(text); return true; }) as typeof process.stdout.write;
    process.stderr.write = ((text: string) => { err.push(text); return true; }) as typeof process.stderr.write;
    try { return { code: await main(argv, async () => stdin, t.run), out: out.join(''), err: err.join('') }; } finally { process.stdout.write = write; process.stderr.write = writeErr; }
  };
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
  state.cases[0]!.stage = 'recomposing'; state.cases[0]!.action = { label: '重组 00', subagent_type: 'x', description: 'y' };
  writeFileSync('jev.json', JSON.stringify(state));
  const loop = ['resume', '--state', 'jev.json', '--hub', 'http://127.0.0.1:9/mcp'];
  for (const stdin of [['synthetic-token-1234'], ['synthetic-token-1234', 'plumb-key'], ['synthetic-token-1234', 'plumb-key', ''], ['synthetic-token-1234', 'plumb-key', '%JEV_API_KEY%']]) {
    const refused = await said(loop, stdin);
    assert.equal(refused.code, 78, JSON.stringify(stdin));
    assert.match(refused.err, /^无权限：Jev 服务未配置（缺密钥 JEV_API_KEY）/);
  }
  const allowed = await said(loop, ['synthetic-token-1234', '%PLUMB_API_KEY%', 'synthetic-jev-key']);
  assert.equal(allowed.code, 0, allowed.out);
  const noToken = await said(loop, []);
  assert.equal(noToken.code, 78);
  assert.match(noToken.err, /^无权限：缺 Hub 令牌（HUB_TOKEN）/);
  assert.equal((await said(['unknown-sub'], [])).code, 64);
});

test('the words 暂时不可用 inside a tool\'s report, a refusal or a case title are no outage; the tool\'s own failure line at the start of its standard error is, for Plumb and for Jev', async () => {
  for (const judge of ['plumb', 'jev'] as const) {
    await world(1);
    const time = clockAt();
    const g = (run: RunTool): Gates => (judge === 'jev' ? jevGates(run, time) : { ...gates(run), now: time });
    // The command check refuses a plan whose step text says the words: the refusal is the tool's answer, not the service's silence.
    let said: ToolRun = { code: 1, stdout: JSON.stringify({ results: [{ title: '接口暂时不可用时的处理', steps: [] }] }), stderr: '参数无效：命令核验未通过（阻断 1 处）：00.json:/steps/0 命令树核对未通过（widget 暂时不可用）；请改命令' };
    const t = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? said : undefined));
    const state = await initState('recompose-run', 'plan-run', judge === 'jev' ? { ...OPEN, judge } : OPEN, 'synthetic-model');
    await writingCases(state);
    const c = state.cases[0]!;
    const woken = () => t.calls.filter((x) => x.tool === 'plumb/plumb.ts').length;

    const refused = await next(state, '编写 00', g(t.run));
    assert.deepEqual([refused.actions.map((a) => a.label), c.attempts.write, c.pending, c.jev_unanswered, c.jev_not_before, woken()], [['编写 00'], 2, undefined, undefined, undefined, 0], `${judge}: back to the writer, nothing waits or counts, nobody is woken`);

    // A failure line that is only on standard output, with nothing on standard error, is not the tool's failure line either.
    said = { code: 1, stdout: '暂时不可用：这是报告里的一行', stderr: '' };
    c.stage = 'writing';
    const quoted = await next(state, '编写 00', g(t.run));
    assert.deepEqual([quoted.actions.map((a) => a.label), c.attempts.write, c.pending, c.jev_unanswered, woken()], [['编写 00'], 3, undefined, undefined, 0], judge);

    // The tool's own failure line is an outage: the case waits, and Plumb is woken where Plumb is the judge.
    said = bad('暂时不可用：服务这会儿答不了');
    c.stage = 'writing';
    const outage = await next(state, '编写 00', g(t.run));
    assert.deepEqual([outage.actions.length, outage.waiting?.map((w) => w.label), c.attempts.write, c.jev_unanswered, woken()], [0, ['编写 00'], 3, judge === 'jev' ? 1 : undefined, judge === 'jev' ? 0 : 1], judge);
    assert.ok(c.pending!.startsWith('命令验证暂时做不了：暂时不可用：服务这会儿答不了'), judge);
  }
});

test('each child of the pipeline gets the key its judge uses and the literal placeholder where another key would be: a stored Jev key never travels in a Plumb or model compile, nor a stored Plumb key in a Jev one', async () => {
  const TOKEN = 'synthetic-token-1234', PLUMB = 'synthetic-plumb-key', JEV = 'synthetic-jev-key';
  const time = clockAt();
  const expected = {
    plumb: { opens: `${TOKEN}\n${PLUMB}\n%JEV_API_KEY%\n`, gates: [`${PLUMB}\n`], other: [JEV] },
    model: { opens: `${TOKEN}\n%PLUMB_API_KEY%\n%JEV_API_KEY%\n`, gates: [undefined], other: [PLUMB, JEV] },
    jev: { opens: `${TOKEN}\n%PLUMB_API_KEY%\n${JEV}\n`, gates: [`${JEV}\n`], other: [PLUMB] },
  } as const;
  for (const judge of ['plumb', 'model', 'jev'] as const) {
    // The client expanded both placeholders: both keys are stored, whatever the compile uses.
    const g = (run: RunTool): Gates => ({ run, hub: 'http://127.0.0.1:9/mcp', plumb: judge === 'plumb' ? 'https://127.0.0.1:9' : '', token: TOKEN, plumbKey: PLUMB, jevKey: JEV, now: time });
    const more = (tool: string) => (tool === 'cmd-verify-plumb.ts' ? ok(JSON.stringify({ judge, review_required_count: 0, steps_checked: 1, checked: 1 })) : undefined);
    const option = judge === 'plumb' ? undefined : judge;
    const heard: Array<{ tool: string; stdin?: string }> = [];

    // A device round: the next plan run is opened, and the case that failed is written again and goes through the gates.
    const first = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }], { ...(option ? { judge: option } : {}), more });
    await rework(first.state, { ...OPENED, ...(option ? { judge: option } : {}) }, 'returns-1', 'notes', g(first.t.run));
    await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"01 round 2"}');
    await next(first.state, '编写 01', g(first.t.run));
    heard.push(...first.t.calls);

    // A case that stopped again: the next plan run is opened without it.
    const second = await afterDevice(() => [], { ...(option ? { judge: option } : {}), more });
    second.state.open = 'open-compile.json';
    const b = second.state.cases[1]!;
    b.stage = 'stopped'; b.attempts = { recompose: 1, write: 5 }; b.stopped = '脚本编写 5 次仍未通过：合成原因'; b.retried = OPEN.plan_run;
    await reopen(second.state, { ...OPENED, ...(option ? { judge: option } : {}) }, undefined, g(second.t.run));
    heard.push(...second.t.calls);

    const stdinOf = (tool: string) => [...new Set(heard.filter((call) => call.tool.endsWith(`/${tool}`)).map((call) => call.stdin))];
    assert.deepEqual(stdinOf('open-compile.ts'), [expected[judge].opens], `${judge}: the three lines the open tool reads`);
    assert.deepEqual(stdinOf('download-run.ts'), [`${TOKEN}\n`], `${judge}: a download needs the Hub token only`);
    assert.deepEqual(stdinOf('cmd-verify-plumb.ts'), expected[judge].gates, `${judge}: the command check gets its own judge's key alone, or nothing`);
    for (const call of heard) for (const key of expected[judge].other) assert.ok(!(call.stdin ?? '').includes(key), `${judge}: ${call.tool} was handed a key this compile does not use`);
    assert.ok(heard.some((call) => call.tool.endsWith('/open-compile.ts')) && heard.some((call) => call.tool.endsWith('/cmd-verify-plumb.ts')), `${judge}: the flow reached the children it is about`);
  }
});

test('judge jev: a key the client finds unusable as written stops the case under a head that says nothing was sent, not as a refusal by the service; retry goes back to its gates', async () => {
  await world(1);
  const time = clockAt();
  let usable = false;
  const local = '无权限：Jev 密钥照现在的写法用不了（密钥为空、太长或含不允许的字符），没有发出任何请求（invalid_key）。请使用者向管理员重新领取 Jev 密钥，保存为客户端密钥 JEV_API_KEY，再启动 compile-flow；计划不用改。';
  const t = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? (usable ? ok(JSON.stringify({ judge: 'jev', review_required_count: 1 })) : gateErr('jev_key_unusable', local)) : undefined));
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
  await writingCases(state);
  const c = state.cases[0]!;
  const step = await next(state, '编写 00', jevGates(t.run, time));
  assert.equal(c.stage, 'stopped');
  assert.ok(c.stopped!.startsWith('Jev 密钥没有通过本地检查，没有发出任何请求，计划没有改：命令验证：无权限：Jev 密钥照现在的写法用不了'), c.stopped);
  assert.ok(!c.stopped!.includes('没有接受密钥') && !c.stopped!.includes('拒绝了密钥'), 'the service refused nothing: it was never asked');
  assert.deepEqual([c.attempts.write, step.actions.length], [1, 0], 'no attempt was spent and no writer was started');
  usable = true;
  const retried = await retry(state, '00', '模型决定：密钥换成能用的写法', { run: t.run });
  assert.deepEqual([c.stage, retried.actions.length, retried.waiting?.map((w) => w.label)], ['writing', 0, ['编写 00']], 'back to its gates, not to a writer');
  assert.deepEqual((await resume(state, jevGates(t.run, time))).ready, ['00']);
});

test('judge jev: the note that the text of the case goes to TypeSafe is written when the first Jev request of the case is made, whatever the gates come to', async () => {
  const JEV_NOTE = /^判断方式：这次按用户选定的方式由 Jev（TypeSafe 的线上判断服务）判断命令验证和场景保真，这条用例的测试用例步骤、写出的命令和手册片段发给 TypeSafe（从第一次问 Jev 起）/;
  const outcomes: Array<[string, ToolRun, (c: CaseState) => void]> = [
    ['no answer yet', gateErr('temporarily_unavailable', SILENT), (c) => assert.equal(c.stage, 'writing')],
    ['the plan is sent back by the command gate', gateErr('invalid_parameters', '参数无效：Jev 命令验证未通过（阻断 1 处）：00.json:/steps/0 命令树核对未通过'), (c) => assert.equal(c.attempts.write, 2)],
    ['the key is refused', gateErr('jev_key_refused', '无权限：Jev 拒绝了密钥（HTTP 401，unauthorized）：合成。请使用者向管理员重新领取 Jev 密钥'), (c) => assert.match(c.stopped!, /^Jev 没有接受密钥，计划没有改：命令验证：/)],
    ['the request log cannot be written', gateErr('jev_log_failed', '参数无效：Jev 的请求记录没有写成（audit_failed）：合成。先修好请求记录的位置和权限'), (c) => assert.match(c.stopped!, /^Jev 的请求记录没有写成，计划没有改：命令验证：/)],
  ];
  for (const [what, said, check] of outcomes) {
    await world(1);
    const t = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? said : undefined));
    const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
    await writingCases(state);
    const c = state.cases[0]!;
    await next(state, '编写 00', jevGates(t.run, clockAt()));
    check(c);
    assert.equal(c.review?.length, 1, `${what}: one note`);
    assert.match(c.review![0]!, JEV_NOTE, what);
  }
});

test('judge jev: a request log that cannot be written stops the case under its sentence, whichever category word the client gave it: no wait, no writer attempt, the plan as it was, and retry goes back to the gates', async () => {
  for (const head of ['参数无效', '暂时不可用']) {
    await world(1);
    const time = clockAt();
    let broken = true;
    const t = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? (broken ? gateErr('jev_log_failed', `${head}：Jev 的请求记录没有写成（audit_failed）：审计文件打不开或写不进。先修好请求记录的位置和权限，再启动 compile-flow；计划不用改。`, head === '暂时不可用' ? SYSEXITS.EX_UNAVAILABLE : SYSEXITS.EX_DATAERR) : ok(JSON.stringify({ judge: 'jev', review_required_count: 1 }))) : undefined));
    const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
    await writingCases(state);
    const c = state.cases[0]!, planFile = join('cases', '00', 'plan', '00.json');
    await writeFile(planFile, '{"plan":"as the writer left it"}');
    const step = await next(state, '编写 00', jevGates(t.run, time));
    assert.deepEqual([c.stage, c.attempts.write, c.pending, c.jev_unanswered, c.jev_not_before, step.actions.length, step.waiting], ['stopped', 1, undefined, undefined, undefined, 0, undefined], head);
    assert.ok(c.stopped!.startsWith('Jev 的请求记录没有写成，计划没有改：命令验证：'), head);
    assert.match(c.stopped!, /Jev 的请求记录没有写成（audit_failed）/);
    assert.equal(readFileSync(planFile, 'utf8'), '{"plan":"as the writer left it"}');
    broken = false;
    const retried = await retry(state, '00', '模型决定：请求记录的位置修好了', { run: t.run });
    assert.deepEqual([c.stage, c.attempts.write, retried.actions.length, retried.waiting?.map((w) => w.label)], ['writing', 1, 0, ['编写 00']], `${head}: back to its gates, not to a writer`);
    assert.deepEqual((await resume(state, jevGates(t.run, time))).ready, ['00'], head);
  }
});

test('judge jev: a question the service rejected is said in the review notes with its reason and the gate goes on: no writer attempt, the tree\'s verdict stands for the step, and a fidelity step without a Jev answer goes to the blind audit with a note that says Jev gave none', async () => {
  await world(1);
  const reason = 'Jev 服务拒绝了这个请求（HTTP 422，request_rejected）';
  // Three steps: the first Jev judged (held for review), the second has no Jev opinion and the tree has no conclusion either (held, unknown), the third has no Jev opinion and the tree passed it.
  const report = { judge: 'jev', review_required_count: 2, jev_no_opinion_count: 2, results: [{ steps: [{ review_required: true }, { review_required: true, jev_no_opinion: { code: 'request_rejected', reason } }, { review_required: false, jev_no_opinion: { code: 'request_rejected', reason } }] }] };
  const summary = { judge: 'jev', checked: 1, written: [], jev_no_opinion: [{ file: '00.json', item: 'doc:00', steps: [{ n: '2', code: 'request_rejected', reason }, { n: '3', code: 'request_rejected', reason }] }] };
  const t = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? ok(JSON.stringify(report)) : tool === 'fidelity-plumb.ts' ? ok(JSON.stringify(summary)) : undefined));
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
  await writingCases(state);
  const c = state.cases[0]!, audits = join('cases', '00', 'audit');
  // The fidelity tool left the brief of this case where it is, with no verdict, as it does for a case it could not put to Jev whole.
  await mkdir(audits, { recursive: true }); await writeFile(join(audits, '00.aaaa1111.brief.json'), '{}');
  const step = await next(state, '编写 00', jevGates(t.run, clockAt()));
  assert.deepEqual([step.actions.map((a) => [a.label, a.subagent_type]), c.stage, c.attempts.write, c.jev_unanswered, c.pending], [[['审计 00', 'case-fidelity:fidelity-auditor']], 'auditing', 1, undefined, undefined], 'the blind audit is asked, and nothing goes back to the writer');
  assert.deepEqual(c.review!.slice(1), [
    `命令验证：第 1 版计划有 2 步 Jev 没有给出答复（${reason}），这些步骤只有命令树检查的结论，没有 Jev 的判断`,
    '命令验证：第 1 版计划有 1 步命令由 Jev 判断，一律只作参考，报告里每一步标需人工复核并带 Jev 给的概率；命令树检查未通过的已经挡住',
    `场景保真：第 1 版计划的步骤 2、3 没有 Jev 的答复（${reason}）；Jev 对它们没有给出判断，这条用例整个交独立盲审给出结论`,
  ]);
  assert.ok(c.review!.every((line) => !/Jev 的判断（未确认）一律只作参考，逐条交独立盲审/.test(line)), 'no note says that Jev judged the case: it did not');
});

test('judge jev: a case whose fidelity state is over the budget of a Jev state was not put to Jev: the review notes say so with its size and the budget, the blind audit is asked, and nothing goes back to the writer', async () => {
  await world(1);
  const report = { judge: 'jev', review_required_count: 1, results: [{ steps: [{ review_required: true }] }] };
  // The tool measured three steps: the largest after the repeated long literals were replaced by names is the one the note names.
  const summary = { judge: 'jev', checked: 1, written: [], over_budget: [{ file: '00.json', item: 'doc:00', verdict_present: false, steps: [{ n: '1', est_tokens: 40100, reduced_est_tokens: 39000 }, { n: '2', est_tokens: 41000, reduced_est_tokens: 39500 }, { n: '3', est_tokens: 33000, reduced_est_tokens: null }] }] };
  const stopped: ToolRun = { code: 1, stdout: JSON.stringify(summary), stderr: '参数无效：1 条自动化用例的保真核对题面超过给 Jev 的题面预算（32768 个估算 token，取自 InfoTest 给 Jev 题面定的预算，不是实测的服务上限），工具不在命令块中间截断，这些用例没有交给 Jev：00.json。' };
  const t = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? ok(JSON.stringify(report)) : tool === 'fidelity-plumb.ts' ? stopped : undefined));
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
  await writingCases(state);
  const c = state.cases[0]!, audits = join('cases', '00', 'audit');
  // The fidelity tool wrote the brief of the case and no verdict, as it does for a case it does not put to Jev.
  await mkdir(audits, { recursive: true }); await writeFile(join(audits, '00.aaaa1111.brief.json'), '{}');
  const step = await next(state, '编写 00', jevGates(t.run, clockAt()));
  assert.deepEqual([step.actions.map((a) => [a.label, a.subagent_type]), c.stage, c.attempts.write, c.jev_unanswered, c.pending], [[['审计 00', 'case-fidelity:fidelity-auditor']], 'auditing', 1, undefined, undefined], 'the blind audit is asked, and nothing goes back to the writer');
  assert.equal(c.review!.at(-1), '场景保真：第 1 版计划的题面约 39500 个估算 token，超过给 Jev 的题面预算（32768），没有问 Jev；这条用例整个交独立盲审给出结论');
  assert.ok(c.review!.every((line) => !/Jev 的判断（未确认）一律只作参考，逐条交独立盲审/.test(line)), 'no note says that Jev judged the case: it did not');
});

test('the stdin lines of the pipeline are read by position: a blank line stays a line', () => {
  const module = new URL('./pipeline.ts', import.meta.url).href;
  const read = (input: string) => JSON.parse(spawnSync(process.execPath, ['--input-type=module', '-e', `import { readStdinLines } from ${JSON.stringify(module)}; console.log(JSON.stringify(await readStdinLines()));`], { input, encoding: 'utf8' }).stdout) as string[];
  assert.deepEqual(read('tok\nplumb\njev\n'), ['tok', 'plumb', 'jev']);
  assert.deepEqual(read('tok\n\njev\n'), ['tok', '', 'jev']);
  assert.deepEqual(read('tok\n\n\n'), ['tok', '', '']);
});

// The compile took its booking itself: the first open said so, and every plan run the pipeline opens afterwards says so again, so that the delivery of the last one still knows.
const ACQUIRED = { ...OPENED, booking_acquired: true };
const bookingOptions = (args: string[]) => args.slice(args.indexOf('--booking'), args.indexOf('--booking') + 4);
const TAKEN = ['--booking', OPENED.booking, '--booking-acquired', 'yes'];
const writtenOpen = (state: { open?: string }) => JSON.parse(readFileSync(state.open!, 'utf8')) as Record<string, unknown>;

test('a rework of a compile that took its booking itself opens its plan run with that said, and the record of that run says it for the next rework', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  const [a, b, c] = state.cases.map((row) => row.autoid);
  await rework(state, ACQUIRED, 'returns-1', 'notes', gates(t.run));
  assert.deepEqual(bookingOptions(openCalls(t.calls)[0]!), TAKEN);
  const record = writtenOpen(state);
  assert.equal(record.booking_acquired, true);
  await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"01 round 2"}');
  assert.deepEqual((await next(state, '编写 01', gates(t.run))).ready, ['00', '01', '02']);
  await returned('returns-2', [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  await rework(state, record, 'returns-2', undefined, gates(t.run));
  assert.deepEqual(openCalls(t.calls).map(bookingOptions), [TAKEN, TAKEN], 'the second rework is opened from the record of the first');
  assert.equal(writtenOpen(state).booking_acquired, true);
  assert.equal(state.open, join('rework-3', 'open-compile.json'));
});

test('a delivery volume, and the next one opened from the record of the first, are opened with the booking said to be the compile\'s', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  state.cases[1]!.device_rounds = 2;
  const [a, , c] = state.cases.map((row) => row.autoid);
  await rework(state, ACQUIRED, 'returns-1', undefined, gates(t.run));
  assert.equal(state.open, join('deliver-1', 'open-compile.json'));
  const first = writtenOpen(state);
  assert.equal(first.booking_acquired, true);
  await returned('returns-2', [{ item: a, verdict: 'pass' }, { item: c, verdict: 'fail' }]);
  await rework(state, first, 'returns-2', undefined, gates(t.run));
  assert.equal(state.open, join('deliver-2', 'open-compile.json'));
  assert.deepEqual(openCalls(t.calls).map(bookingOptions), [TAKEN, TAKEN]);
  assert.equal(writtenOpen(state).booking_acquired, true);
});

test('a reopen of a compile that took its booking itself says so to the plan run it opens, and the record of that run keeps it', async () => {
  const { state, t } = await afterDevice(() => []);
  state.open = 'open-compile.json';
  await writeFile('refused.json', JSON.stringify({ schema: 'merge-refused@1', plan_run: OPEN.plan_run, merge_run: 'run_01mergemergemergemerge0', cases: [{ item: 'doc:01', requirement: 'workbook_verified', words: '合成：工作簿第 3 行和计划不一致' }] }));
  await reopen(state, ACQUIRED, 'refused.json', gates(t.run));
  assert.deepEqual(bookingOptions(openCalls(t.calls)[0]!), TAKEN);
  assert.equal(state.open, join('reopen-1', 'open-compile.json'));
  assert.equal(writtenOpen(state).booking_acquired, true);
});

test('a booking the user already had is not said to be the compile\'s by any later open, and a record that says it in another way is refused before anything is opened', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  const calls = t.calls.length, before = structuredClone(state);
  for (const mangled of ['yes', 'true', false, 1, null]) {
    await assert.rejects(rework(state, { ...OPENED, booking_acquired: mangled }, 'returns-1', undefined, gates(t.run)), /--open 里的 booking_acquired 不是 true；--open 写 open-compile\.ts 写的文件，不手改/, String(mangled));
    await assert.rejects(reopen(state, { ...OPENED, booking_acquired: mangled }, undefined, gates(t.run)), /--open 里的 booking_acquired 不是 true/, String(mangled));
  }
  assert.deepEqual([t.calls.length, state], [calls, before], 'nothing was opened and no round was counted');
  await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
  assert.equal(openCalls(t.calls)[0]!.includes('--booking-acquired'), false);
  assert.equal(Object.hasOwn(writtenOpen(state), 'booking_acquired'), false);
});

test('recordNote and pipeline.ts note validate failure analysis notes against device outputs', async () => {
  await world(1);
  const autoid = stateAutoid(0);
  const returnsDir = 'returns-note';
  const line = '% Unknown command: widget init';
  await mkdir(join(returnsDir, 'j', 'cases', autoid), { recursive: true });
  await writeFile(join(returnsDir, 'j', 'cases', autoid, 'log.txt'), '步骤 1\n' + line + '\n');
  await writeFile(join(returnsDir, 'j', 'cases', autoid, 's.txt'), 'dut0# widget init\n' + line + '\n');
  await writeFile(join(returnsDir, 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: [{ item: autoid, verdict: 'fail', log: join('j', 'cases', autoid, 'log.txt'), sessions: { dut0: join('j', 'cases', autoid, 's.txt') } }] }] }));
  const result = { judged: '无结论：设备不认这条命令（模型的判断，未经确认）', cause: '设备回答未知命令', remedy: '改用手册里的写法后再上机', evidence: line };
  const kept = await recordNote({ dir: 'notes', autoid, index: '00', round: 2, result: { ...result, attribution: 'unattributed' }, returns: returnsDir });
  assert.equal(kept.file, join('notes', '00.json'));
  const sessionNote = await recordNote({ dir: 'notes', autoid, index: '00', round: 2, result: { ...result, evidence: 'dut0# widget init' }, returns: returnsDir });
  assert.equal(sessionNote.note.evidence, 'dut0# widget init');
  await assert.rejects(recordNote({ dir: 'notes', autoid, index: '00', round: 1, result: { ...result, evidence: '不在设备输出里' }, returns: returnsDir }), /evidence does not match the latest test execution output verbatim/);
  await assert.rejects(recordNote({ dir: 'notes', autoid, index: '../0', round: 1, result }), /Invalid --index/);
  const b64 = Buffer.from(JSON.stringify(result)).toString('base64');
  const okNote = await runPipe(['note', '--dir', 'notes-cli', '--autoid', autoid, '--index', '00', '--round', '1', '--returns', returnsDir, '--result', b64], []);
  assert.deepEqual([okNote.code, JSON.parse(okNote.out), okNote.err], [0, { written: join('notes-cli', '00.json'), autoid, round: 1 }, '']);
  const badB64 = await runPipe(['note', '--dir', 'notes-cli', '--autoid', autoid, '--index', '00', '--round', '1', '--result', '%%%%'], []);
  assert.equal(badB64.code, 64); assert.match(badB64.err, /^Invalid parameters:/); assert.doesNotMatch(badB64.err, /[\u4e00-\u9fff]/);
  const badRound = await runPipe(['note', '--dir', 'notes-cli', '--autoid', autoid, '--index', '00', '--round', '0', '--result', b64], []);
  assert.equal(badRound.code, 64); assert.match(badRound.err, /^Invalid parameters:/); assert.doesNotMatch(badRound.err, /[\u4e00-\u9fff]/);
  const badAttribution = await runPipe(['note', '--dir', 'notes-cli', '--autoid', autoid, '--index', '00', '--round', '1', '--result', Buffer.from(JSON.stringify({ ...result, attribution: 'nonsense' })).toString('base64')], []);
  assert.equal(badAttribution.code, 65);
  for (const part of ['attribution', '"nonsense"', ...ATTRIBUTION]) assert.ok(badAttribution.err.includes(part), `the refusal names the position, the value received and every code allowed: ${part}`);
  await writeFile(join(returnsDir, 'j', 'cases', autoid, 's.txt'), 'progress 10%\rprogress 100%\r\nready');
  for (const [evidence, code] of [['progress 10%progress 100%', 65], ['progress 10%\rprogress 100%', 0], ['progress 100%\nready', 0]] as const) {
    const input = Buffer.from(JSON.stringify({ ...result, evidence })).toString('base64');
    const parsed = await runPipe(['note', '--dir', 'notes-cli', '--autoid', autoid, '--index', '00', '--round', '1', '--returns', returnsDir, '--result', input], []);
    assert.equal(parsed.code, code, JSON.stringify(evidence));
  }

});

test('a conclusion whose judged and remedy name a run or a reference is recorded as it was handed back: the refusal had 34 firings and caught no real error (owner 2026-12-20, item 17; evidence p11-refusal-evidence)', async () => {
  await world(1);
  const autoid = stateAutoid(0);
  const run = 'run_' + '0123456789abcdefghijklmnop', tree = 'tree:' + 'a'.repeat(64), source = 'src:' + 'b'.repeat(64), user = 'usr_' + '0123456789abcdefghijklmnop';
  const result = { judged: `没有得出结论：历史计划 ${run} 同写法（模型的判断，未经确认）`, cause: '设备回答未知命令', remedy: `请管理员 ${user} 复核 ${source}，引用 ${tree}/commands/curl`, evidence: '% Unknown command: widget init' };
  const written = await recordNote({ dir: 'notes-ids', autoid, index: '00', round: 1, result });
  assert.deepEqual([written.note.judged, written.note.remedy], [result.judged, result.remedy], 'the sentences are kept as the analyser wrote them');
  assert.deepEqual(JSON.parse(readFileSync(written.file, 'utf8')).cases[autoid].remedy, result.remedy);
  const viaCommand = await runPipe(['note', '--dir', 'notes-ids-cli', '--autoid', autoid, '--index', '00', '--round', '1', '--result', Buffer.from(JSON.stringify(result)).toString('base64')], []);
  assert.deepEqual([viaCommand.code, viaCommand.err], [0, '']);
});

function stateAutoid(n: number) { return '99000000000000' + String(1000 + n); }

test('rework forwards --autoid for single-case compiles and rejects conflicting scope/exclude', async () => {
  const { state, t } = await afterDevice(([a]) => [{ item: a, verdict: 'fail' }]);
  await assert.rejects(rework(structuredClone(state), { ...OPENED, autoid: stateAutoid(0), scope: { words: 'x', cases: [stateAutoid(0)] } }, 'returns-1', undefined, gates(t.run)), /autoid 不能和 scope 或 exclude/);
  const singleState = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  singleState.cases = [singleState.cases[0]!]; singleState.cases[0]!.stage = 'ready';
  await mkdir(join('cases', '00', 'ready'), { recursive: true }); await mkdir(join('cases', '00', 'plan'), { recursive: true });
  await writeFile(join('cases', '00', 'ready', '00.json'), '{"plan":"single"}'); await writeFile(join('cases', '00', 'plan', '00.json'), '{"plan":"single"}');
  await returned('returns-single', [{ item: singleState.cases[0]!.autoid, verdict: 'fail' }]);
  await rework(singleState, { ...OPENED, autoid: singleState.cases[0]!.autoid }, 'returns-single', undefined, gates(t.run));
  const opened = openCalls(t.calls)[0]!;
  assert.equal(flagOf(opened, '--autoid'), singleState.cases[0]!.autoid);
  assert.equal(opened.includes('--scope'), false);
  assert.equal(opened.includes('--exclude'), false);
});

test('T8.1 and decision 218: a plan that repeats a command the device refused goes back to its writer before the judges, a plan the audit calls changed goes back too, and a failure the kept analysis attributes to the device may send the command again', async () => {
  await world(1);
  let gateCalls = 0, fidelityVerdict: 'changed' | 'preserved' = 'changed', returnsRound = 0;
  const autoid = `990000000000001000`, sources = Object.entries(OTHER_BED_DOCS).map(([slot, external]) => ({ slot, external, reference: 'src:' + external.split('@')[1] }));
  await writeFile(join('plan-run', 'run.json'), JSON.stringify({ run: OPEN.plan_run, sources }));
  const t = tools((tool) => {
    if (tool === 'cmd-verify-plumb.ts' || tool === 'fidelity-brief.ts' || tool === 'fidelity-plumb.ts') gateCalls += 1;
    if (tool === 'fidelity-apply.ts') {
      return ok(JSON.stringify({
        ready: fidelityVerdict === 'preserved',
        merged: [],
        attention: fidelityVerdict === 'preserved' ? [] : [{ file: '00.json', state: '未确认', message: '判断错误，步骤 1 改动' }],
        skipped: [],
        rows: [{ file: '00.json', n: '1', verdict: fidelityVerdict, step_indices: [0], rationale: '为避开设备拒收改写了命令条件' }],
      }));
    }
    if (tool === 'submit-records.ts') return accepted('n/r00');
    if (tool === 'open-compile.ts') {
      const idx = t.calls.filter((c) => c.tool === 'case-compile/open-compile.ts').length + 1;
      const out = t.calls.findLast((c) => c.tool === 'case-compile/open-compile.ts')!.args;
      const outPath = out[out.indexOf('--out') + 1]!;
      writeFileSync(outPath, JSON.stringify({ ...OPENED, schema: 'open-compile@1', plan_run: `run_01rework000000000000000${idx}` }));
    }
    if (tool === 'download-run.ts') {
      const out = t.calls.findLast((c) => c.tool === 'case-compile/download-run.ts')!.args;
      const dir = out[out.indexOf('--out') + 1]!;
      mkdirSync(join(dir, 'items'), { recursive: true }); mkdirSync(join(dir, 'briefs'), { recursive: true });
      writeFileSync(join(dir, 'items', '00.json'), JSON.stringify({ id: 'doc:00', fields: { autoid, title: '合成 00' } }));
      writeFileSync(join(dir, 'briefs', '00.md'), '合成简报');
      const record = { status: 'pass', test_case_identifier: { id: autoid, source_ref: 'subject' },
        test_inputs: { actions: [{ adaptation: { commands: ['widget bad cmd'] } }] } };
      mkdirSync(join(dir, 'records'), { recursive: true });
      writeFileSync(join(dir, 'records', '00.json'), JSON.stringify({ record, record_sha256: recordSha256(record), source: 'subject', run: OPEN.recompose_run }));
      writeFileSync(join(dir, 'run.json'), JSON.stringify({ run: out[out.indexOf('--run') + 1]!, sources }));
    }
    if (tool === 'carry-plans.ts') return ok(JSON.stringify({ schema: 'carry-plans@1', carried: [], needs_recheck: [], skipped: { rework: [autoid] } }));
    return undefined;
  });
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  await writeFile(join('records', '00.json'), '{}');
  await resume(state, gates(t.run));
  await next(state, '重组 00', gates(t.run));
  await mkdir(join('cases', '00', 'plan'), { recursive: true });
  const badPlan = { item: 'doc:00', handling: 'handled', slots: { plan: [{ text: 'p', quotes: [], data: { steps: [{ object: 'dut0', method: 'cmd_config', args: ['widget bad cmd'], keywords: {}, author_step_refs: ['1'] }], blocks: [], expects: [] } }] } };
  await writeFile(join('cases', '00', 'plan', '00.json'), JSON.stringify(badPlan));
  fidelityVerdict = 'preserved';
  await next(state, '编写 00', gates(t.run));
  assert.equal(state.cases[0]!.stage, 'ready');

  const writeReturns = async (name: string) => {
    returnsRound += 1;
    await mkdir(name, { recursive: true });
    await writeFile(join(name, 'index.json'), JSON.stringify({
      schema: 'device-returns@1',
      jobs: [{ outcome: 'effective', rows: [{ item: autoid, verdict: 'fail', syntax_rejected: [{ command: 'widget bad cmd', token: 'bad', prompt: 'dut0(config)#' }] }] }],
    }));
  };
  await writeReturns('returns-r1');
  // The analysis kept for this round names the writer as the cause: the refused command is the writer's to change.
  await mkdir('notes-r1', { recursive: true });
  await writeFile(join('notes-r1', '00.json'), JSON.stringify({ round: 1, cases: { [autoid]: { judged: '未通过', remedy: '改写命令', attribution: 'producer_error' } } }));
  await rework(state, OPENED, 'returns-r1', 'notes-r1', gates(t.run));
  assert.equal(state.cases[0]!.prior!.at(-1)!.attribution, 'producer_error', 'the cause the kept analysis registered stays with the round');
  assert.equal(state.cases[0]!.prior_rejections?.length, 1);
  assert.deepEqual(state.cases[0]!.prior_rejections![0]!.author_step_refs, ['1']);

  const writing = t.calls.findLast(c => c.tool === 'case-compile/task-brief.ts')!.args;
  assert.ok(writing[writing.indexOf('--note') + 1]!.includes('/record/test_inputs/actions/0/adaptation/commands/0'));

  // Repeating the rejected command in round 2 short-circuits BEFORE judge gates without touching device_rounds
  const gatesBefore = gateCalls;
  await writeFile(join('cases', '00', 'plan', '00.json'), JSON.stringify(badPlan));
  const rep = await next(state, '编写 00', gates(t.run));
  assert.equal(gateCalls, gatesBefore, 'short-circuit must invoke zero judge gates');
  assert.equal(state.cases[0]!.device_rounds, 1);
  const noteCall = t.calls.findLast((c) => c.tool === 'case-compile/task-brief.ts')!.args;
  assert.match(noteCall[noteCall.indexOf('--note') + 1] ?? '', /widget bad cmd/);
  assert.match(noteCall[noteCall.indexOf('--note') + 1] ?? '', /dut0\.cmd_config/, 'the refusal names the call the device refused');

  // The call is part of what the device refused (the record of 2026-12-20): the same command through another method of the object goes on to the judges,
  // and so it does for a state written by 0.5.34, which held the rejection without its call and gets it again from the files of the round.
  assert.deepEqual(state.cases[0]!.prior_rejections![0]!.sent_through, [{ object: 'dut0', method: 'cmd_config' }]);
  delete state.cases[0]!.prior_rejections![0]!.sent_through;
  const otherMethod = { ...badPlan, slots: { plan: [{ ...badPlan.slots.plan[0]!, data: { ...badPlan.slots.plan[0]!.data, steps: [{ ...badPlan.slots.plan[0]!.data.steps[0]!, method: 'cmd_enable' }] } }] } };
  fidelityVerdict = 'changed';
  const gatesBeforeOther = gateCalls;
  await writeFile(join('cases', '00', 'plan', '00.json'), JSON.stringify(otherMethod));
  await next(state, '编写 00', gates(t.run));
  assert.ok(gateCalls > gatesBeforeOther, 'the command through another method reaches the judges, not the writer again for repeating it');
  await writeFile(join('cases', '00', 'plan', '00.json'), JSON.stringify(badPlan));
  const gatesBeforeSame = gateCalls;
  await next(state, '编写 00', gates(t.run));
  assert.equal(gateCalls, gatesBeforeSame, 'and through the call that was refused it is still sent back before the judges, the call read from the files of the round');

  // Decision 218: a rewritten plan that the audit calls changed goes back to its writer; nothing stops to wait for a person.
  fidelityVerdict = 'changed';
  await writeFile(join('cases', '00', 'plan', '00.json'), JSON.stringify({ item: 'doc:00', handling: 'handled', slots: { plan: [{ text: 'p', quotes: [], data: { steps: [{ object: 'dut0', method: 'cmd_config', args: ['widget safe alt'], keywords: {}, author_step_refs: ['1'] }], blocks: [], expects: [] } }] } }));
  const sentBack = await next(state, '编写 00', gates(t.run));
  assert.equal(state.cases[0]!.stage, 'writing');
  assert.equal('conflicts' in sentBack, false);
  const backNote = t.calls.findLast((c) => c.tool === 'case-compile/task-brief.ts')!.args;
  assert.match(backNote[backNote.indexOf('--note') + 1] ?? '', /Previous attempt failed: Scenario fidelity audit failed: Step 1 marked changed by fidelity auditor/);

  // Decision 218: when the kept analysis attributes the failure to the device, the refused command may be sent again, which is the confirmation on the device.
  state.cases[0]!.prior!.at(-1)!.attribution = 'target_side';
  fidelityVerdict = 'preserved';
  const gatesBeforeConfirm = gateCalls;
  await writeFile(join('cases', '00', 'plan', '00.json'), JSON.stringify(badPlan));
  const fin = await next(state, '编写 00', gates(t.run));
  assert.ok(gateCalls > gatesBeforeConfirm, 'the plan reaches the judges instead of being sent back for repeating the command');
  assert.equal(state.cases[0]!.stage, 'ready');
  assert.equal(fin.ready.length, 1);
});

test('Batch 3 12-5: pipeline.ts stop reports step/remote jobs, keeps booking while job runs, and auto-releases booking when idle', async (t) => {
  const { createServer } = await import('node:http');
  const { stopCompile } = await import('./pipeline.ts');
  const MERGE_RUN = 'run_01stopmerge000000000000000';
  const PLAN_RUN_STOP = 'run_01stopplan0000000000000000';
  const BOOKING_RUN = 'run_01stopbook0000000000000000';
  const JOB_ID = 'f'.repeat(64);
  let activeEnded: string | null = null;
  let releasedBooking: string | null = null;
  const srv = createServer(async (req, res) => {
    const url = req.url ?? '';
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    if (url === `/run-export/${PLAN_RUN_STOP}/successors`) {
      res.end(JSON.stringify({ schema: 'run-successors@1', run: PLAN_RUN_STOP, successors: [{ run: MERGE_RUN, pack: 'case-compile', started_at: '2026-11-28T00:00:00.000Z', parameters: {}, sources: [{ slot: 'workbook', reference: 'src:' + '1'.repeat(64) }] }] }));
      return;
    }
    if (url === `/run-export/${MERGE_RUN}/jobs`) {
      res.end(JSON.stringify({ schema: 'run-jobs@1', run: MERGE_RUN, jobs: [{ job: JOB_ID, verification_run: MERGE_RUN, plan_run: PLAN_RUN_STOP, items: ['990000000000001000'], sha256: '2'.repeat(64), frozen: false, outcome: 'effective', ended: activeEnded, rows: null }] }));
      return;
    }
    if (url === '/mcp') {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { params?: { name?: string; arguments?: Record<string, unknown> } };
      if (body.params?.name === 'start_run' && body.params.arguments?.pack === 'test-bed') {
        releasedBooking = String((body.params.arguments.parameters as Record<string, unknown>)?.booking ?? '');
        res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '已释放' }], structuredContent: { call_result: 'ok', acceptance: 'accepted' }, isError: false } }));
        return;
      }
    }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => srv.close(() => resolve())));
  const hubUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}/mcp`;

  const dir = await mkdtemp(join(tmpdir(), 'pipeline-stop-'));
  process.chdir(dir);
  await mkdir('recompose-run/items', { recursive: true });
  await mkdir('plan-run/items', { recursive: true });
  await writeFile('open-compile.json', JSON.stringify({ recompose_run: OPEN.recompose_run, plan_run: PLAN_RUN_STOP, booking: BOOKING_RUN, booking_acquired: true, inventory: 'doc:doc:bed-topology' }));
  await writeFile('pipeline.json', JSON.stringify({ schema: 'compile-pipeline@1', width: 6, max_attempts: 5, model: 'm', recompose_run: OPEN.recompose_run, plan_run: PLAN_RUN_STOP, recompose_dir: 'recompose-run', plan_dir: 'plan-run', records_dir: 'records', open: 'open-compile.json', cases: [] }));
  await writeFile('compile-checkpoint.json', JSON.stringify({ schema: 'compile-checkpoint@1', node: 'wait_returns', idempotency: {}, refusals: 0, verified: 0, counted_refusals: [], resubmitted_merges: {}, stopped_unsent: {} }));

  // Case 1: remote job still active -> keep booking, report active job
  const running = await stopCompile({ statePath: 'pipeline.json', hub: hubUrl, token: 'tok' });
  assert.equal(running.stopped_at_step, '等待设备测试执行');
  assert.equal(running.active_remote_jobs.length, 1);
  assert.equal(running.active_remote_jobs[0]!.run, MERGE_RUN);
  assert.equal(running.environment_released, false);
  assert.equal(running.booking?.state, 'kept');
  assert.equal(releasedBooking, null);

  // Case 2: remote job finished -> auto-release booking via test-bed release
  activeEnded = 'done';
  const idle = await main(['stop', '--state', 'pipeline.json', '--hub', hubUrl], async () => ['tok']);
  assert.equal(idle, 0);
  assert.equal(releasedBooking, BOOKING_RUN);
  const cp = JSON.parse(readFileSync('compile-checkpoint.json', 'utf8'));
  assert.equal(cp.stopped_by_user, true);
  assert.equal(cp.environment_released, true);
});

test('a stop that names a booking its caller does not hold never says the environment was released: the lease view tells whether it is still held, and without it the answer says it does not know', async (t) => {
  const { createServer } = await import('node:http');
  const { stopCompile } = await import('./pipeline.ts');
  const PLAN_RUN = 'run_01stopplan0000000000000001', BOOKING_RUN = 'run_01stopbook0000000000000001';
  const notHolder = { call_result: 'error', errors: [{ code: 'test-bed.not_holder', message: `你没有持有这个预订（${BOOKING_RUN}）：这次运行的血缘里没有未过期的租约行`, fix: 'booking 写你自己的预订运行的编号；别人的预订不能续期或释放' }] };
  let view: 'held' | 'free' | 'unlisted' | 'refused' = 'held';
  const asked: string[] = [];
  const srv = createServer(async (req, res) => {
    const url = req.url ?? '';
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    if (url === `/run-export/${PLAN_RUN}/successors`) { res.end(JSON.stringify({ schema: 'run-successors@1', run: PLAN_RUN, successors: [] })); return; }
    if (url === '/mcp') {
      const name = (JSON.parse(Buffer.concat(chunks).toString('utf8')) as { params?: { name?: string } }).params?.name ?? '';
      asked.push(name);
      const reply = (isError: boolean, envelope: unknown) => res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '合成' }], structuredContent: envelope, isError } }));
      if (name === 'start_run') { reply(true, notHolder); return; }
      if (name === 'list_task_packs') {
        if (view === 'refused') { reply(true, { call_result: 'error', errors: [{ code: 'SOURCE_UNAVAILABLE', message: '暂时不可用' }] }); return; }
        const held = view === 'held' ? [{ key: 'bed/bed-a/dev0', since: '2026-11-27T00:00:00.000Z', until: null, run: BOOKING_RUN, jobs: [], mine: false }] : [];
        reply(false, { call_result: 'ok', packs: [], context: { leases: view === 'unlisted' ? [] : [{ prefix: 'bed/', packs: ['test-bed'], registrations: [], held }], observations: [] } });
        return;
      }
    }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => srv.close(() => resolve())));
  const hubUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}/mcp`;
  const folder = async () => { const dir = await mkdtemp(join(tmpdir(), 'pipeline-stop-named-')); await writeFile(join(dir, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, plan_run: PLAN_RUN, booking: BOOKING_RUN, booking_acquired: true, inventory: 'doc:doc:bed-topology' })); return dir; };
  // Each view is asked in a work folder of its own: a folder whose checkpoint records the booking as released asks the Hub nothing (below).
  for (const [shown, state, released, said] of [
    ['held', 'not_released', false, /测试环境预订 \S+ 未释放（.*仍被持有，没有释放）/],
    ['free', 'released', true, /测试环境预订 \S+ 已自动释放/],
    ['unlisted', 'unknown', false, /测试环境预订 \S+ 是否已释放未知（.*读不到这个预订的设备在 Hub 里还被不被持有）/],
    ['refused', 'unknown', false, /测试环境预订 \S+ 是否已释放未知（.*读不到这个预订的设备在 Hub 里还被不被持有）/],
  ] as const) {
    view = shown; asked.length = 0;
    const dir = await folder();
    const result = await stopCompile({ statePath: join(dir, 'pipeline.json'), hub: hubUrl, openPath: join(dir, 'open-compile.json'), token: 'tok' });
    assert.deepEqual([result.booking?.state, result.environment_released], [state, released], shown);
    assert.match(result.message, said, shown);
    assert.deepEqual(asked, ['start_run', 'list_task_packs'], shown);
    assert.equal(JSON.parse(readFileSync(join(dir, 'compile-checkpoint.json'), 'utf8')).environment_released, released, `${shown}: the checkpoint says what the answer says`);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'compile-checkpoint.json'), 'utf8')).released_bookings ?? [], released ? [BOOKING_RUN] : [], `${shown}: only a booking that is released is recorded as released`);
  }

  // A booking the checkpoint records as released is not asked of the Hub again: the Hub would refuse (the stop holds nothing), the call log would keep the refusal, and the
  // answer would say "released" of a booking this stop did not release. It says what is true: it was released before.
  view = 'free'; asked.length = 0;
  const again = await folder(), stopAgain = () => stopCompile({ statePath: join(again, 'pipeline.json'), hub: hubUrl, openPath: join(again, 'open-compile.json'), token: 'tok' });
  const first = await stopAgain();
  assert.deepEqual([first.booking?.state, first.environment_released, asked], ['released', true, ['start_run', 'list_task_packs']]);
  asked.length = 0;
  const second = await stopAgain();
  assert.deepEqual([second.booking, second.bookings, second.environment_released, asked], [{ run: BOOKING_RUN, state: 'released_before' }, [{ role: 'ran_on', run: BOOKING_RUN, state: 'released_before' }], true, []], 'nothing is asked of the Hub');
  assert.match(second.message, new RegExp(`测试环境预订 ${BOOKING_RUN} 在此前已释放，这次没有再释放`));
  assert.equal(JSON.parse(readFileSync(join(again, 'compile-checkpoint.json'), 'utf8')).environment_released, true);
});

test('a stop settles the booking the compile ran on and the one its launch was given when that is another, each released only when the compile or the launch took it itself or the user asks; the record\'s own booking, or none, leaves the record\'s to say', async (t) => {
  const { createServer } = await import('node:http');
  const { stopCompile } = await import('./pipeline.ts');
  const PLAN_RUN = 'run_01stopplan0000000000000002', RECORDED = 'run_01stopbook0000000000000002', GIVEN = 'run_01stopbook0000000000000003';
  const asked: Array<{ booking: string; inventory: string }> = [];
  const srv = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    if (req.url === `/run-export/${PLAN_RUN}/successors`) { res.end(JSON.stringify({ schema: 'run-successors@1', run: PLAN_RUN, successors: [] })); return; }
    if (req.url === '/mcp') {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { params?: { name?: string; arguments?: { pack?: string; inputs?: { inventory?: { external?: string } }; parameters?: { booking?: string } } } };
      if (body.params?.name === 'start_run' && body.params.arguments?.pack === 'test-bed') {
        asked.push({ booking: String(body.params.arguments.parameters?.booking), inventory: String(body.params.arguments.inputs?.inventory?.external) });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '已释放' }], structuredContent: { call_result: 'ok', acceptance: 'accepted' }, isError: false } }));
        return;
      }
    }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => srv.close(() => resolve())));
  const hubUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}/mcp`;
  const RECORDED_CALL = { booking: RECORDED, inventory: 'doc:doc:other-topology' }, GIVEN_CALL = { booking: GIVEN, inventory: 'doc:doc:bed-topology' };
  // Every case has a work folder of its own: what one stop releases its checkpoint records, and a later stop in the same folder does not ask the Hub for it again.
  // The compile was opened under RECORDED, which its first launch took itself; the stop is given GIVEN.
  const folder = async (record: Record<string, unknown> = { booking_acquired: true }) => {
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-stop-given-'));
    await writeFile(join(dir, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, plan_run: PLAN_RUN, booking: RECORDED, inventory: 'doc:doc:other-topology', ...record }));
    return dir;
  };
  const stop = async (extra: { booking?: { run: string; acquired: boolean }; keepBooking?: boolean; releaseBooking?: boolean } = {}, record?: Record<string, unknown>) => {
    const dir = await folder(record); asked.length = 0;
    return { dir, result: await stopCompile({ statePath: join(dir, 'pipeline.json'), hub: hubUrl, openPath: join(dir, 'open-compile.json'), token: 'tok', ...extra }) };
  };
  const checkpoint = (dir: string) => JSON.parse(readFileSync(join(dir, 'compile-checkpoint.json'), 'utf8'));

  const both = await stop({ booking: { run: GIVEN, acquired: true } });
  assert.deepEqual(asked, [RECORDED_CALL, GIVEN_CALL], 'the booking the compile ran on is released with its own inventory, then the one this stop was given, with the default one: the record\'s inventory belongs to its own booking');
  assert.deepEqual([both.result.booking, both.result.environment_released], [{ run: GIVEN, state: 'released' }, true]);
  assert.deepEqual(both.result.bookings, [{ role: 'ran_on', run: RECORDED, state: 'released' }, { role: 'given', run: GIVEN, state: 'released' }]);
  assert.match(both.result.message, new RegExp(`测试环境预订 ${RECORDED} 已自动释放；测试环境预订 ${GIVEN} 已自动释放`));
  assert.deepEqual([checkpoint(both.dir).booking.run, checkpoint(both.dir).released_bookings], [GIVEN, [RECORDED, GIVEN]], 'the checkpoint says what the answer says, and records both as released');

  const brought = await stop({ booking: { run: GIVEN, acquired: false } });
  assert.deepEqual([asked, brought.result.bookings, brought.result.environment_released], [[RECORDED_CALL], [{ role: 'ran_on', run: RECORDED, state: 'released' }, { role: 'given', run: GIVEN, state: 'kept', asked: false }], false], 'the compile took its own booking and releases it; the booking this launch brought is left where it is');
  assert.match(brought.result.message, new RegExp(`测试环境预订 ${GIVEN} 仍保留（不是本次编译预订的`));
  assert.deepEqual(checkpoint(brought.dir).released_bookings, [RECORDED]);
  const forced = await stop({ booking: { run: GIVEN, acquired: false }, releaseBooking: true });
  assert.deepEqual([asked, forced.result.bookings.map((b) => b.state)], [[RECORDED_CALL, GIVEN_CALL], ['released', 'released']], 'a release the user asks for counts for both');
  const kept = await stop({ booking: { run: GIVEN, acquired: true }, keepBooking: true });
  assert.deepEqual([asked, kept.result.bookings.map((b) => [b.state, b.asked]), kept.result.environment_released], [[], [['kept', true], ['kept', true]], false], 'keeping counts for both');
  // The compile did not take its own booking: only the one this launch took itself is released.
  const mine = await stop({ booking: { run: GIVEN, acquired: true } }, { booking_acquired: undefined });
  assert.deepEqual([asked, mine.result.bookings.map((b) => [b.run, b.state])], [[GIVEN_CALL], [[RECORDED, 'kept'], [GIVEN, 'released']]]);

  // The record's own booking, or none: the record says whether the compile took it, and its inventory is the one released with.
  for (const [name, extra] of [['its own booking', { booking: { run: RECORDED, acquired: false } }], ['none', {}]] as const) {
    const recorded = await stop(extra);
    assert.deepEqual([asked, recorded.result.booking, recorded.result.bookings.length], [[RECORDED_CALL], { run: RECORDED, state: 'released' }, 1], name);
  }

  // A stop before anything was opened has no record to name a booking: the booking it was given is the only one there is.
  asked.length = 0;
  const none = await mkdtemp(join(tmpdir(), 'pipeline-stop-none-'));
  const bare = await stopCompile({ statePath: join(none, 'pipeline.json'), hub: hubUrl, openPath: join(none, 'open-compile.json'), booking: { run: GIVEN, acquired: true }, token: 'tok' });
  assert.deepEqual([asked, bare.booking, bare.bookings], [[GIVEN_CALL], { run: GIVEN, state: 'released' }, [{ role: 'given', run: GIVEN, state: 'released' }]]);

  // The command line: the two options name the booking, and say it incoherently only before anything is read.
  const dir = await folder();
  asked.length = 0;
  const viaCli = await main(['stop', '--state', join(dir, 'pipeline.json'), '--hub', hubUrl, '--open', join(dir, 'open-compile.json'), '--booking', GIVEN, '--booking-acquired', 'yes'], async () => ['tok']);
  assert.deepEqual([viaCli, asked], [0, [RECORDED_CALL, GIVEN_CALL]]);
  for (const [words, said] of [
    [['--booking-acquired', 'yes'], /--booking-acquired 要和 --booking 一起写/],
    [['--booking', GIVEN, '--booking-acquired', 'true'], /--booking-acquired 只能写 yes/],
    [['--booking', 'nope'], /--booking 不是运行编号/],
  ] as const) {
    asked.length = 0;
    const stderr: string[] = [], write = process.stderr.write;
    process.stderr.write = ((chunk: string | Uint8Array) => { stderr.push(String(chunk)); return true; }) as typeof process.stderr.write;
    let code: number;
    try { code = await main(['stop', '--state', join(dir, 'pipeline.json'), '--hub', hubUrl, '--open', join(dir, 'open-compile.json'), ...words], async () => ['tok']); } finally { process.stderr.write = write; }
    assert.equal(code, 64, words.join(' '));
    assert.match(stderr.join(''), said, words.join(' '));
    assert.deepEqual(asked, [], words.join(' '));
  }
});

// The end of a launch that delivers nothing (pipeline.ts stop --end): a compile that opened and has nothing to deliver is settled as a stop settles it; a launch that did not get to open
// its compile releases the booking it took itself, and nothing else.
async function bookingServer(t: { after: (fn: () => Promise<void>) => void }, plans: string[] = []) {
  const { createServer } = await import('node:http');
  const asked: Array<{ booking: string; inventory: string }> = [], paths: string[] = [];
  const srv = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    paths.push(req.url ?? '');
    const successors = /^\/run-export\/(run_\w+)\/successors$/.exec(req.url ?? '');
    if (successors && plans.includes(successors[1]!)) { res.end(JSON.stringify({ schema: 'run-successors@1', run: successors[1], successors: [] })); return; }
    if (req.url === '/mcp') {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { params?: { name?: string; arguments?: { pack?: string; inputs?: { inventory?: { external?: string } }; parameters?: { booking?: string } } } };
      if (body.params?.name === 'start_run' && body.params.arguments?.pack === 'test-bed') {
        asked.push({ booking: String(body.params.arguments.parameters?.booking), inventory: String(body.params.arguments.inputs?.inventory?.external) });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '已释放' }], structuredContent: { call_result: 'ok', acceptance: 'accepted' }, isError: false } }));
        return;
      }
    }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => srv.close(() => resolve())));
  return { asked, paths, url: `http://127.0.0.1:${(srv.address() as { port: number }).port}/mcp` };
}

test('a compile that opened and has nothing to deliver settles its bookings as a stop does, says it in sentences without a run number, and writes what it released into the checkpoint', async (t) => {
  const { settleCompile } = await import('./pipeline.ts');
  const PLAN_RUN = 'run_01setlplan0000000000000001', RECORDED = 'run_01setlbook0000000000000001', GIVEN = 'run_01setlbook0000000000000002';
  const hub = await bookingServer(t, [PLAN_RUN]);
  const folder = async (record: Record<string, unknown> = { booking_acquired: true }) => {
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-settle-'));
    await writeFile(join(dir, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, plan_run: PLAN_RUN, booking: RECORDED, inventory: 'doc:doc:other-topology', ...record }));
    return dir;
  };
  const settle = async (extra: { booking?: { run: string; acquired: boolean }; keepBooking?: boolean; releaseBooking?: boolean } = {}, record?: Record<string, unknown>) => {
    const dir = await folder(record); hub.asked.length = 0;
    return { dir, result: await settleCompile({ statePath: join(dir, 'pipeline.json'), hub: hub.url, openPath: join(dir, 'open-compile.json'), token: 'tok', end: 'nothing_delivered', ...extra }) };
  };

  const taken = await settle();
  assert.deepEqual(hub.asked, [{ booking: RECORDED, inventory: 'doc:doc:other-topology' }], 'the booking the compile took itself is released, with the inventory it was opened with');
  assert.deepEqual([taken.result.schema, taken.result.end, taken.result.environment_released, taken.result.booking, taken.result.lines], ['compile-settle@1', 'nothing_delivered', true, { run: RECORDED, state: 'released' }, ['测试环境的预订已释放。']]);
  assert.deepEqual(JSON.parse(readFileSync(join(taken.dir, 'compile-checkpoint.json'), 'utf8')).released_bookings, [RECORDED]);
  assert.ok(!JSON.stringify(taken.result.lines).includes(RECORDED), 'no run number in what the user reads');
  assert.equal(JSON.parse(readFileSync(join(taken.dir, 'compile-checkpoint.json'), 'utf8')).stopped_by_user, undefined, 'it is no stop the user asked for');

  // The compile did not take its booking: it stays, and says so; the user's own word to release counts, and so does his word to keep.
  const brought = await settle({}, { booking_acquired: undefined });
  assert.deepEqual([hub.asked, brought.result.lines, brought.result.environment_released], [[], ['测试环境的预订仍保留（不是这次编译预订的）。不再使用时请要求释放。'], false]);
  const forced = await settle({ releaseBooking: true }, { booking_acquired: undefined });
  assert.deepEqual([hub.asked.length, forced.result.lines], [1, ['测试环境的预订已释放。']]);
  const kept = await settle({ keepBooking: true });
  assert.deepEqual([hub.asked, kept.result.lines], [[], ['测试环境的预订按要求保留。']]);

  // This launch was given another booking: both are settled, the compile's first, and one the checkpoint records as released is not asked of the Hub again.
  const both = await settle({ booking: { run: GIVEN, acquired: true } });
  assert.deepEqual(hub.asked.map((row) => row.booking), [RECORDED, GIVEN]);
  assert.deepEqual(both.result.lines, ['两份测试环境的预订都已释放。']);
  hub.asked.length = 0;
  const later = await settleCompile({ statePath: join(both.dir, 'pipeline.json'), hub: hub.url, openPath: join(both.dir, 'open-compile.json'), token: 'tok', end: 'nothing_delivered', booking: { run: GIVEN, acquired: true } });
  assert.deepEqual([hub.asked, later.lines, later.environment_released], [[], ['两份测试环境的预订在此前都已释放，这次没有再释放。'], true]);

  // Devices that may still run hold the bookings: the Hub cannot say the jobs ended (no answer for the plan run named by the record: not found), so nothing is released.
  const unsure = await mkdtemp(join(tmpdir(), 'pipeline-settle-'));
  await writeFile(join(unsure, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, plan_run: 'run_01setlplan0000000000000002', booking: RECORDED, booking_acquired: true, inventory: 'doc:doc:bed-topology' }));
  hub.asked.length = 0;
  const held = await settleCompile({ statePath: join(unsure, 'pipeline.json'), hub: hub.url, openPath: join(unsure, 'open-compile.json'), token: 'tok', end: 'nothing_delivered' });
  assert.deepEqual([hub.asked, held.environment_released, held.active_remote_jobs_unknown, held.lines], [[], false, true, ['测试环境的预订暂未释放（查不清设备上还有没有没做完的测试执行）。不再使用时请要求释放。']]);
});

test('a launch that did not get to open its compile releases the booking it took itself and no other: what the record names, a booking it brought, a release it is asked for and keeping are all left alone', async (t) => {
  const { settleCompile } = await import('./pipeline.ts');
  const GIVEN = 'run_01setlbook0000000000000003', OTHER = 'run_01setlbook0000000000000004';
  const hub = await bookingServer(t);
  const empty = async () => mkdtemp(join(tmpdir(), 'pipeline-notopened-'));
  const close = async (extra: Record<string, unknown>, dir?: string) => { const here = dir ?? await empty(); hub.asked.length = 0; hub.paths.length = 0; return { dir: here, result: await settleCompile({ statePath: join(here, 'pipeline.json'), hub: hub.url, openPath: join(here, 'open-compile.json'), token: 'tok', end: 'not_opened', ...extra } as Parameters<typeof settleCompile>[0]) }; };

  const taken = await close({ booking: { run: GIVEN, acquired: true } });
  assert.deepEqual(hub.asked, [{ booking: GIVEN, inventory: 'doc:doc:bed-topology' }], 'the default inventory: nothing was opened that named one');
  assert.deepEqual([taken.result.environment_released, taken.result.bookings, taken.result.lines], [true, [{ role: 'given', run: GIVEN, state: 'released' }], ['测试环境的预订已释放。']]);
  assert.deepEqual(hub.paths.filter((path) => path.startsWith('/run-export/')), [], 'nothing was opened, so there are no devices to ask about');
  assert.throws(() => readFileSync(join(taken.dir, 'compile-checkpoint.json'), 'utf8'), { code: 'ENOENT' }, 'nothing was opened, so there is no checkpoint to write into');
  assert.match(taken.result.message, /^这次编译没有开成：测试环境预订 \S+ 已自动释放。$/);

  const brought = await close({ booking: { run: GIVEN, acquired: false } });
  assert.deepEqual([hub.asked, brought.result.lines], [[], ['测试环境的预订仍保留（不是这次编译预订的）。不再使用时请要求释放。']]);
  const asked = await close({ booking: { run: GIVEN, acquired: true }, keepBooking: true });
  assert.deepEqual([hub.asked, asked.result.lines], [[], ['测试环境的预订按要求保留。']]);
  const forced = await close({ booking: { run: GIVEN, acquired: false }, releaseBooking: true });
  assert.deepEqual([hub.asked, forced.result.lines], [[], ['测试环境的预订仍保留（不是这次编译预订的）。不再使用时请要求释放。']], 'a release asked for is for a compile that is done, not for one that never opened');
  const none = await close({});
  assert.deepEqual([hub.asked, none.result.booking, none.result.bookings, none.result.lines, none.result.environment_released], [[], null, [], [], false]);

  // A compile that is open is not over: the open record names runs that hang under the booking, so nothing is released whatever the launch says.
  const open = await empty();
  await writeFile(join(open, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, plan_run: 'run_01setlplan0000000000000003', booking: OTHER, booking_acquired: true }));
  const going = await close({ booking: { run: GIVEN, acquired: true } }, open);
  assert.deepEqual([hub.asked, going.result.bookings.map((row) => [row.role, row.state, row.reason])], [[], [['ran_on', 'kept', '这次编译已经开出运行，还要接着做'], ['given', 'kept', '这次编译已经开出运行，还要接着做']]]);
  assert.deepEqual(going.result.lines, ['两份测试环境的预订都暂未释放（这次编译已经开出运行，还要接着做）。不再使用时请要求释放。']);

  // The command line.
  const stdout: string[] = [], write = process.stdout.write, stderr: string[] = [], writeErr = process.stderr.write;
  process.stdout.write = ((chunk: string | Uint8Array) => { stdout.push(String(chunk)); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => { stderr.push(String(chunk)); return true; }) as typeof process.stderr.write;
  try {
    const dir = await empty();
    const given = ['--state', join(dir, 'pipeline.json'), '--hub', hub.url, '--open', join(dir, 'open-compile.json')];
    hub.asked.length = 0;
    assert.equal(await main(['stop', ...given, '--end', 'not_opened', '--booking', GIVEN, '--booking-acquired', 'yes'], async () => ['tok']), 0);
    assert.deepEqual(hub.asked.map((row) => row.booking), [GIVEN]);
    assert.equal(JSON.parse(stdout.join('')).schema, 'compile-settle@1');
    for (const [words, said] of [
      [['--end', 'sometime'], /--end 只能写 nothing_delivered 或 not_opened（收到 sometime）/],
      [['--end', 'not_opened', '--release-booking', 'yes', '--booking', GIVEN], /--release-booking 不能和 --end not_opened 一起写/],
      [['--end', 'nothing_delivered', '--keep-booking', 'yes', '--release-booking', 'yes'], /--keep-booking 和 --release-booking 不能一起写/],
      [['--end', 'nothing_delivered', '--booking-acquired', 'yes'], /--booking-acquired 要和 --booking 一起写/],
    ] as const) {
      hub.asked.length = 0; stderr.length = 0;
      assert.equal(await main(['stop', ...given, ...words], async () => ['tok']), 64, words.join(' '));
      assert.match(stderr.join('') + stdout.join(''), said, words.join(' '));
      assert.deepEqual(hub.asked, [], words.join(' '));
    }
  } finally { process.stdout.write = write; process.stderr.write = writeErr; }
});

test('the checkpoint the flow writes whole keeps the bookings a closing tool recorded as released since it read it, and takes in nothing that is not a booking', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pipeline-checkpoint-'));
  const RELEASED = 'run_01chkpbook0000000000000001', LATER = 'run_01chkpbook0000000000000002';
  const base = { schema: 'compile-checkpoint@1', node: 'deliver', idempotency: {}, refusals: 0, verified: 0, counted_refusals: [] };
  const write = (checkpoint: unknown) => main(['checkpoint', '--state', join(dir, 'pipeline.json'), '--result', Buffer.from(JSON.stringify(checkpoint)).toString('base64')]);
  const read = () => JSON.parse(readFileSync(join(dir, 'compile-checkpoint.json'), 'utf8'));
  assert.equal(await write(base), 0);
  assert.equal(read().released_bookings, undefined, 'a checkpoint nothing was released from says nothing of it');
  await writeFile(join(dir, 'compile-checkpoint.json'), JSON.stringify({ ...base, released_bookings: [RELEASED] }));
  assert.equal(await write({ ...base, node: 'wait_returns' }), 0);
  assert.deepEqual([read().node, read().released_bookings], ['wait_returns', [RELEASED]], 'the flow\'s own copy knows nothing of what was released; the file does');
  assert.equal(await write({ ...base, released_bookings: [LATER, 'not a booking', RELEASED, 7] }), 0);
  assert.deepEqual(read().released_bookings, [RELEASED, LATER], 'each once, the recorded first, and only what is a booking run');
});

test('toWriter passes --item and --index to refresh-late for on-demand single-case brief creation', async () => {
  await world(2);
  const t = tools((tool) => tool === 'submit-records.ts' ? accepted('n/r00') : undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  state.cases[0]!.stage = 'recomposing'; state.cases[0]!.attempts.recompose = 1;
  await writeFile(join('records', '00.json'), '{}');
  await next(state, '重组 00', gates(t.run));
  const refreshCalls = t.calls.filter((call) => call.tool === 'case-compile/refresh-late.ts').map((call) => call.args);
  assert.equal(refreshCalls.length, 1);
  assert.equal(flagOf(refreshCalls[0]!, '--item'), 'doc:00');
  assert.equal(flagOf(refreshCalls[0]!, '--index'), '00');
});

// Decision 252: a register another compile left beside a new open record would name that compile's runs, so it goes with its compile.
// The failure analyses of its first round go with it too: on 2026-12-15 the third compile of one mind map in one folder stood before 125 of them, written by the
// second under the names its own analyses would be given, and of 164 analysis subagents that found their output written already 159 had read it before writing.
test('what a compile of several batches keeps for its later batches is set aside with it: the register of their runs and the records handed in to each, and the failure analyses of its first round', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pipeline-aside-'));
  process.chdir(dir);
  writeFileSync('open-compile.json', JSON.stringify({ schema: 'open-compile@1', recompose_run: 'run_01recomposerecompose00', plan_run: 'run_01planplanplanplanplan00' }));
  writeFileSync('open-compile.batches.json', '{}');
  writeFileSync('pipeline.json', JSON.stringify({ records_dir: 'records' }));
  for (const name of ['records', 'records-submit', 'records-submit-b2', 'records-submit-b3', 'records-submit-backup', 'notes-of-mine', 'analysis']) mkdirSync(name);
  writeFileSync(join('analysis', '003.json'), '{}');
  const aside = await setAside({ state: 'pipeline.json', open: 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run' });
  assert.equal(aside.into, 'previous-compile-1');
  assert.deepEqual(readdirSync('.').sort(), ['notes-of-mine', 'previous-compile-1', 'records-submit-backup'], 'what the compile did not write stays');
  assert.deepEqual(readdirSync('previous-compile-1').sort(), ['analysis', 'open-compile.batches.json', 'open-compile.json', 'pipeline.json', 'records', 'records-submit', 'records-submit-b2', 'records-submit-b3']);
  assert.deepEqual(readdirSync(join('previous-compile-1', 'analysis')), ['003.json']);
});

test('rework after renew takes the first free rework directory when rework-<round> already exists from before renew', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  mkdirSync('rework-2', { recursive: true });
  writeFileSync(join('rework-2', 'marker.txt'), 'pre-renew');
  const step = await rework(state, OPENED, 'returns-1', 'notes', gates(t.run));
  assert.deepEqual([step.round, step.reworked, step.carried], [2, ['01'], ['00', '02']]);
  assert.deepEqual([state.plan_dir, state.open], [join('rework-3', 'plan-run'), join('rework-3', 'open-compile.json')]);
  assert.equal(readFileSync(join('rework-2', 'marker.txt'), 'utf8'), 'pre-renew', 'existing pre-renew rework directory is left untouched');
});

test('renew sends a carried plan with fidelity stripped through re-gating instead of straight to ready', async () => {
  const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })));
  const strippedAutoid = state.cases[1]!.autoid;
  const run: RunTool = async (skill, tool, args, stdin) => {
    const out = await t.run(skill, tool, args, stdin);
    if (tool === 'carry-plans.ts' && out.code === 0) {
      const parsed = JSON.parse(out.stdout) as { carried: Array<{ autoid: string; file: string; sha256: string; fidelity?: string }> };
      for (const row of parsed.carried) if (row.autoid === strippedAutoid) row.fidelity = 'stripped';
      return { ...out, stdout: JSON.stringify(parsed) };
    }
    if (tool === 'check-plan.ts') return ok(JSON.stringify({ mode: 'plan', ok: true }));
    if (tool === 'cmd-verify-plumb.ts') return ok(JSON.stringify({ ok: true }));
    if (tool === 'fidelity-brief.ts') return ok(JSON.stringify({ briefs: 1 }));
    if (tool === 'fidelity-plumb.ts') return ok(JSON.stringify({ ok: true, passed: true }));
    return out;
  };
  const step = await renew(state, OPENED, {}, gates(run));
  assert.equal(step.message.includes('1 条重新过关口'), true, step.message);
  assert.equal(readFileSync(join('cases', '01', 'plan', '01.json'), 'utf8'), '{"plan":"01 carried"}', 'stripped plan is copied into plan/ before re-gating');
  assert.equal(t.calls.some((call) => call.tool === 'case-compile/check-plan.ts' && call.args.some((arg) => arg.includes(join('cases', '01', 'plan', '01.json')))), true, 're-gated through check-plan');
  assert.equal(t.calls.some((call) => call.tool === 'case-compile/open-compile.ts' && call.args.includes('--booking-fallback')), true, 'renew without explicit booking passes --booking-fallback yes');
});

test('renew onto a new booking omits the released booking\'s pinned bed documents so open-compile binds the new booking\'s revisions', async () => {
  let head = OTHER_BED_DOCS;
  const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })), { bookingDocuments: () => head });
  head = BED_DOCS;
  const newBooking = 'run_01newbookingnewbooking0001';
  const step = await renew(state, { ...OPENED, version: 'v1' }, { booking: newBooking, bookingAcquired: true }, gates(t.run));
  assert.match(step.message, /3 条写好的计划原样结转/);
  const openArgs = openCalls(t.calls).at(-1)!;
  assert.equal(flagOf(openArgs, '--booking'), newBooking);
  assert.equal(flagOf(openArgs, '--booking-acquired'), 'yes');
  assert.equal(flagOf(openArgs, '--version'), 'v1');
  assert.deepEqual([flagOf(openArgs, '--contract'), flagOf(openArgs, '--inventory'), flagOf(openArgs, '--profile')], [undefined, undefined, undefined], 'renew onto a different booking does not forward the earlier booking\'s bed documents');
  const recorded = JSON.parse(readFileSync(state.open!, 'utf8'));
  assert.deepEqual([recorded.booking, recorded.contract, recorded.inventory, recorded.profile], [newBooking, BED_DOCS.contract, BED_DOCS.inventory, BED_DOCS.profile]);
});

test('startup host snapshots probe representative client and servers via host-read.ts and surface host-reads/*.txt in writer notes', async () => {
  await world(2);
  await mkdir(join('plan-run', 'sources'), { recursive: true });
  await writeFile(join('plan-run', 'sources', 'profile.json'), JSON.stringify({ bed: 'bed-a', seats: [{ object: 'DEV_0', device: 'dev0', ordinal: 0 }] }));
  await writeFile(join('plan-run', 'sources', 'inventory.json'), JSON.stringify({
    schema: 'test-bed-manifest@1',
    beds: [{
      name: 'bed-a',
      devices: [
        { name: 'dev0', type: 'load-balancer', ipv4: ['192.0.2.10/24'], ipv6: [] },
        { name: 'clientc', type: 'client', ipv4: ['192.0.2.20/24'], ipv6: [] },
        { name: 'clientd', type: 'client', ipv4: ['192.0.2.21/24'], ipv6: [] },
        { name: 'server231', type: 'server', ipv4: ['192.0.2.31/24'], ipv6: [] },
        { name: 'server213', type: 'server', ipv4: ['192.0.2.32/24'], ipv6: [] },
        { name: 'server999', type: 'server', ipv4: ['192.0.2.33/24'], ipv6: [] },
      ],
      services: [],
      reserved: [],
    }],
  }));
  const t = tools((tool) => (tool === 'submit-records.ts' ? accepted('n/r00') : undefined));
  const started: Array<{ tool: string; args: string[]; stdin?: string }> = [];
  const start = (skill: string, tool: string, args: string[], stdin?: string) => {
    started.push({ tool: `${skill}/${tool}`, args, stdin });
    if (tool === 'host-read.ts') {
      const host = args[args.indexOf('--host') + 1]!;
      const out = args[args.indexOf('--out') + 1]!;
      if (host === 'clientc') writeFileSync(out, '# 主机 clientc\n# 仅供\nLinux 6.6\n/usr/bin/curl\n');
    }
  };
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, booking: 'run_01bookingbookingbooking0', inventory: 'doc:doc:selected-inventory' }, 'synthetic-model');
  assert.deepEqual(state.host_reads?.hosts, ['clientc', 'server231', 'server213']);

  await resume(state, { ...gates(t.run), start });
  assert.deepEqual(
    started.filter((s) => s.tool === 'case-compile/host-read.ts').map((s) => [s.args[s.args.indexOf('--host') + 1], s.args[s.args.indexOf('--out') + 1], s.stdin]),
    [
      ['clientc', join('host-reads', 'env-clientc.txt'), 'synthetic-token-1234\n'],
      ['server231', join('host-reads', 'env-server231.txt'), 'synthetic-token-1234\n'],
      ['server213', join('host-reads', 'env-server213.txt'), 'synthetic-token-1234\n'],
    ],
  );
  writeFileSync(join('host-reads', 'ports-routerb.txt'), '# 主机 routerb\n# 仅供\nLISTEN 443\n');
  await writeFile(join('records', '00.json'), '{}');
  await next(state, '重组 00', { ...gates(t.run), start });
  const writerCall = t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts' && c.args.includes('write')).at(-1)!;
  const note = writerCall.args[writerCall.args.indexOf('--note') + 1]!;
  assert.match(note, /Linux 主机只读环境快照/);
  assert.match(note, /clientc 在 host-reads[\\/]env-clientc\.txt（2 行）/);
  assert.match(note, /ports-routerb 在 host-reads[\\/]ports-routerb\.txt（1 行）/);
  assert.match(note, /server231 读到后在 host-reads[\\/]env-server231\.txt/);
});

test('writeEnded removes stray sibling json scratch files from cases/<k>/plan before running cmd-verify-plumb', async () => {
  await world(1);
  const t0 = tools((tool) => (tool === 'submit-records.ts' ? accepted('n/r00') : undefined));
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  await resume(state, gates(t0.run));
  await writeFile(join('records', '00.json'), '{}');
  await next(state, '重组 00', gates(t0.run));
  await mkdir(join('cases', '00', 'plan'), { recursive: true });
  await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
  await writeFile(join('cases', '00', 'plan', 'scratch-draft.json'), '{"not":"a plan"}');
  await next(state, '编写 00', gates(t0.run));
  assert.equal(existsSync(join('cases', '00', 'plan', '00.json')), true);
  assert.equal(existsSync(join('cases', '00', 'plan', 'scratch-draft.json')), false);
});

test('pruneStrayPlanFiles leaves the plan of the case and the files that are not json, and removes every other json file', async () => {
  await world(1);
  const dir = join('cases', '00', 'plan');
  await mkdir(dir, { recursive: true });
  for (const name of ['00.json', 'probe.json', 'draft.json', 'notes.txt']) await writeFile(join(dir, name), '{}');
  await pruneStrayPlanFiles(dir, '00.json');
  assert.deepEqual(readdirSync(dir).sort(), ['00.json', 'notes.txt']);
  await pruneStrayPlanFiles(join('cases', '01', 'plan'), '01.json');
});

test('incompatible execution_context discloses allowed sessions on recompose attempt 1 and resets to recomposition on retry', async () => {
  await world(1);
  const { documents } = await import('../testing/managed.ts');
  const { MANIFEST_DOC } = await import('../functions/test-support.ts');
  const { contractDoc, profileDoc } = documents();
  const planRun = OPEN.plan_run;
  await mkdir(join('plan-run', 'sources'), { recursive: true });
  const putSource = async (slot: string, doc: unknown) => {
    const bytes = JSON.stringify(doc);
    const sha = createHash('sha256').update(bytes).digest('hex');
    await writeFile(join('plan-run', 'sources', `${slot}.json`), bytes);
    return { slot, ref: `src:${sha}`, sha, file: `sources/${slot}.json`, bytes: Buffer.byteLength(bytes) };
  };
  const contractSrc = await putSource('contract', contractDoc);
  const manifestSrc = await putSource('inventory', MANIFEST_DOC);
  const profileSrc = await putSource('profile', profileDoc);
  await writeFile(join('plan-run', 'sources.json'), JSON.stringify(
    [contractSrc, manifestSrc, profileSrc].map((s) => ({ slot: s.slot, reference: s.ref, sha256: s.sha, file: s.file, media_type: 'application/json', bytes: s.bytes })),
  ));
  await writeFile(join('plan-run', 'run.json'), JSON.stringify({
    run: planRun,
    sources: [contractSrc, manifestSrc, profileSrc].map((s) => ({ slot: s.slot, reference: s.ref })),
    items: [{ id: 'doc:00', fields: { autoid: '990000000000001000', title: '合成用例 00' }, location: { selector: 'n/00' } }],
    groups: [{ kind: 'case-compile', contract: `doc:contract@${contractSrc.sha}`, manifest: `doc:inventory@${manifestSrc.sha}`, profile: `doc:profile@${profileSrc.sha}` }],
  }));
  const t = tools(() => undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const c = state.cases[0]!;
  c.batch = 2;
  c.stage = 'recomposing';
  c.attempts.recompose = 1;
  const badRecord = { item: 'n/r00', execution_context: { segment: { named: false }, identity: 'observer权限', depth: 0, quote: 'observer权限执行' } };
  await writeFile(join('records', '00.json'), JSON.stringify(badRecord));

  // Attempt 1 refusal discloses pointer, received value, and allowed execution_contexts from profile.
  const firstStep = await next(state, '重组 00', gates(t.run));
  assert.equal(c.stage, 'recomposing');
  assert.equal(c.attempts.recompose, 2);
  const note1 = flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts')!.args, '--note') ?? '';
  assert.match(note1, /\/execution_context/);
  assert.match(note1, /"observer权限"/);
  assert.match(note1, /identity="observer"/);
  assert.equal(firstStep.actions[0]?.subagent_type, 'case-compile:compile-recomposer');

  // Simulate accepted bad record stopped at writeEnded (onlyMissingSession + incompatibleScope): retry resets back to recomposition and removes stale artifacts.
  c.stage = 'stopped';
  c.record_accepted = true;
  c.attempts.recompose = 2;
  c.attempts.write = 1;
  c.stopped = '重组记录要求的分区和身份没有对应的受管会话，保留本次计划。';
  await writeFile(join('plan-run', 'late.json'), JSON.stringify({
    schema: 'run-late@1',
    run: planRun,
    resolved_at: '2026-12-16T00:00:00Z',
    late: { inputs: [{ slot: 'recomposition_result', run: OPEN.recompose_run }], refresh: null },
    items: [{ id: 'doc:00', late: { recomposition: { run: OPEN.recompose_run, record_sha256: 'a'.repeat(64), record: badRecord } } }],
  }));
  await mkdir('records-accepted', { recursive: true });
  await writeFile(join('records-accepted', '00.json'), JSON.stringify(badRecord));
  await mkdir('records-submit-b2', { recursive: true });
  await writeFile(join('records-submit-b2', 'answer-1-1.txt'), 'stale');
  await writeFile(join('plan-run', 'briefs', '00.md'), 'stale brief');
  await mkdir(join('plan-run', 'records'), { recursive: true });
  await writeFile(join('plan-run', 'records', '00.json'), JSON.stringify(badRecord));
  await mkdir(join('cases', '00', 'plan'), { recursive: true });
  await writeFile(join('cases', '00', 'plan', '00.json'), '{}');

  const retried = await retry(state, '00', '自动重做这一条', gates(t.run));
  assert.equal(c.stage, 'recomposing');
  assert.equal(c.record_accepted, false);
  assert.equal(c.attempts.recompose, 1);
  assert.equal(c.attempts.write, 0);
  assert.equal(c.retried, planRun);
  assert.equal(existsSync(join('records', '00.json')), false);
  assert.equal(existsSync(join('records-accepted', '00.json')), false);
  assert.equal(existsSync('records-submit-b2'), false);
  assert.equal(existsSync(join('plan-run', 'briefs', '00.md')), false);
  assert.equal(existsSync(join('plan-run', 'records', '00.json')), false);
  assert.equal(existsSync(join('cases', '00', 'plan', '00.json')), false);
  assert.equal(retried.actions[0]?.subagent_type, 'case-compile:compile-recomposer');
  const retryNote = flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts')!.args, '--note') ?? '';
  assert.match(retryNote, /"observer权限"/);
  assert.match(retryNote, /identity="observer"/);
});

test('refreshLateDir removes stale briefs when a recomposition record_sha256 changes', async () => {
  const { createServer } = await import('node:http');
  const { refreshLateDir } = await import('../functions/refresh-late.ts');
  const dir = await mkdtemp(join(tmpdir(), 'refresh-late-changed-'));
  const run = 'run_01refreshlatechanged0001';
  await mkdir(join(dir, 'items'), { recursive: true });
  await mkdir(join(dir, 'briefs'), { recursive: true });
  await writeFile(join(dir, 'run.json'), JSON.stringify({ run }));
  await writeFile(join(dir, 'items', '00.json'), JSON.stringify({ id: 'doc:00' }));
  await writeFile(join(dir, 'briefs', '00.md'), 'old brief');
  const lateDoc = (sha: string) => ({
    schema: 'run-late@1',
    run,
    resolved_at: '2026-12-16T00:00:00Z',
    late: { inputs: [{ slot: 'recomposition_result', run: 'run_01recomp0000000000000001' }], refresh: null },
    items: [{ id: 'doc:00', late: { recomposition: { run: 'run_01recomp0000000000000001', record_sha256: sha, record: { item: 'n/r00' } } } }],
  });
  await writeFile(join(dir, 'late.json'), JSON.stringify(lateDoc('a'.repeat(64))));
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(lateDoc('b'.repeat(64))));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  try {
    const port = (server.address() as { port: number }).port;
    let briefSawMissing = false;
    const result = await refreshLateDir({
      origin: `http://127.0.0.1:${port}`,
      bearer: 'tok',
      run,
      dir,
      brief: async (d, opts) => {
        briefSawMissing = !existsSync(join(d, 'briefs', '00.md'));
        assert.deepEqual(opts?.indices, ['00']);
        await writeFile(join(d, 'briefs', '00.md'), 'new brief');
        return { briefs: 1 };
      },
    });
    assert.equal(briefSawMissing, true, 'stale brief must be removed before writeBriefs when record_sha256 changes');
    assert.deepEqual(result.changed, ['doc:00']);
    assert.equal(readFileSync(join(dir, 'briefs', '00.md'), 'utf8'), 'new brief');
  } finally {
    server.close();
  }
});
