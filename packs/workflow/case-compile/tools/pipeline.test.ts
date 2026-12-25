import { recordSha256 } from '../functions/recomposition.ts';
import { position } from '../functions/round-position.ts';
import { writeBatchRuns } from '../functions/batch-runs.ts';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { main as openCompile } from './open-compile.ts';
import { assertEnglish } from '../testing/english.ts';
import { makeSkills } from '../testing/tool-skills.ts';
import { BED_DOCS, OTHER_BED_DOCS, bookingRow, compileProjection } from '../testing/tool-projection.ts';
import { expandText } from '../functions/length-literals.ts';
import { applyFidelityBriefs } from '../functions/fidelity-apply.ts';
import { buildFidelityBriefs } from '../functions/fidelity-brief.ts';
import { ATTRIBUTION, type Attribution } from '../functions/generated/vocabulary.ts';
import { plumbGatePayloadError, type PlumbGateErrorCode } from '../functions/plumb-cli.ts';
import { SYSEXITS, type SysExitCode } from '../functions/sysexits.ts';
import { buildCaseIdSet, extractCaseDeviceEvidence, parsePriorPlanSnapshot } from '../functions/rework-history.ts';
import { authoringBrief, policyOf, type BriefKnowledge, type BriefNode } from '../functions/authoring-brief.ts';
import { writeBriefCommands } from './authoring-brief.ts';
import { agentsAtOnce } from '../functions/agents-at-once.ts';
import { runCheckPlan } from './check-plan.ts';
import { askPlanFaults, collect, compileInputs, hostsLeft, initState, main, next, onlyMissingSession, openWhole, positionOf, keepPlanFault, pruneStrayPlanFiles, recordNote, recordStatus, rebook, renew, reopen, resume, resumeJudge, rework, setAside, siblingReference, stopCase, summary, takeApart, takeUp, type Came, type CaseState, type Gates, type PipelineState, type RunTool, type ToolRun } from './pipeline.ts';
import { shortReference } from '../functions/plan-defaults.ts';
import { MANIFEST_DOC } from '../functions/test-support.ts';
import { ATTRIBUTION_CAUSE, lackingCause, stopCause } from '../functions/root-cause.ts';
import { STOPS } from '../functions/stop-words.ts';
import { HOST_PACKAGES_LINE } from '../functions/device-read-lines.ts';
import { packageLines } from '../functions/package-names.ts';
import { isPlan, planText } from '../functions/plan-files.ts';
import { CLOSING, CONFLICT_CLOSINGS_BEFORE, MAX_ROUNDS, MAX_VOLUMES, VOLUMES_CLOSING, VOLUMES_WRITTEN_AGAIN } from '../functions/delivery.ts';

// Owner, 2026-12-21: Circle runs agent retries. The former pack-controlled reassignment, attempt-budget,
// automatic stopped-case retry and repeated judge-tool tests were removed. The compile stories exercise the failure paths.
test('a locked session gap is classified only when it is the sole typed problem', () => {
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
/** Cases as people read of them: by the number of the mind map, with the title where they are one or two. */
const someOf = (...cases: number[]) => ({ n: cases.length, cases: cases.slice(0, 5).map((n) => ({ autoid: stateAutoid(n), title: `合成用例 0${n}` })) });
/** What a step says that it brought. */
const cameOf = (step: { came?: Came[] }): Came => { assert.equal(step.came?.length, 1, JSON.stringify(step.came)); return step.came![0]!; };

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
  const before = process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS;
  try {
    process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = '12';
    await world(75);
    await writeFile('open-compile.json', JSON.stringify(OPEN));
    const t = tools(() => undefined);
    const args = ['init', '--recompose-run', 'recompose-run', '--plan-run', 'plan-run', '--open', 'open-compile.json', '--model', 'synthetic-model', '--state', 'pipeline.json'];
    const refused = await runPipe([...args, '--width', '2'], [], t.run);
    assert.notEqual(refused.code, 0);
    assert.match(refused.err, /未知选项 --width/);
    assert.ok(!existsSync('pipeline.json'));
    const initialized = await runPipe(args, [], t.run);
    assert.equal(initialized.code, 0, initialized.err);
    const step = JSON.parse(initialized.out) as { actions: unknown[]; queued: number };
    const opened = JSON.parse(readFileSync('pipeline.json', 'utf8')) as PipelineState;
    assert.deepEqual([step.actions.length, step.queued, opened.cases.length, opened.width, opened.width_given], [12, 63, 75, 12, undefined]);

    const legacy = { ...await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model'), width: 2, width_given: 2 };
    await writeFile('legacy.json', JSON.stringify(legacy));
    const resumed = await runPipe(['resume', '--state', 'legacy.json', '--hub', 'http://127.0.0.1:9/mcp', '--plumb', 'https://127.0.0.1:9'], ['synthetic-token-1234', 'synthetic-plumb-key'], t.run);
    assert.equal(resumed.code, 0, resumed.err);
    const nextStep = JSON.parse(resumed.out) as { actions: unknown[]; queued: number };
    const kept = JSON.parse(readFileSync('legacy.json', 'utf8')) as PipelineState;
    assert.deepEqual([nextStep.actions.length, nextStep.queued, kept.cases.length, kept.width, kept.width_given], [12, 63, 75, 12, 2]);
  } finally {
    if (before === undefined) delete process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS;
    else process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = before;
  }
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
  assert.match(step.message, /^等待启动 6 个子代理，正在进行 6 个，排队 2 条，就绪 0 条$/);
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
  assert.equal(state.cases[2]!.stage, 'stopped');
  assert.equal(state.cases[2]!.stopped, '合成：Hub 暂时收不到');
  delete state.cases[2]!.pending;
  delete state.cases[1]!.action;
  await assert.rejects(resume(state, gates(t.run)), /这份状态没有记下 重组 01 派出的任务/);
});


test('an unsafe writer destination stops with the tool failure', async () => {
  await world(1);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const g = gates(tools(() => undefined).run);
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
  const noteOf = () => { const task = t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts').at(-1)!; return task.args.includes('--given') ? task.args[task.args.indexOf('--given') + 1]! : null; };
  return { state, run, calls: t.calls, started, start, noteOf };
}
test('before a case is written the booked device is asked, without waiting, for each read-only command of its brief that needs no parameter, and the task says where the outputs are', async () => {
  const w = await readWorld((line, out) => { if (line === 'show widget name') writeFileSync(out, '# 合成\n# 合成\nwidget-a 1\nwidget-b 2\n'); });
  assert.deepEqual({ ...w.state.device_reads }, { booking: 'run_01bookingbookingbooking0', inventory: 'doc:doc:selected-inventory', device: 'dev0', bed: 'bed-a', lines: {}, asked: {} });
  const step = await next(w.state, '重组 00', { ...gates(w.run), start: w.start });
  assert.deepEqual(step.actions.map((a) => a.label), ['编写 00']);
  assert.equal(w.calls.some((c) => c.tool === 'case-compile/device-read.ts'), false, 'no read is waited for: the dispatch is not held');
  assert.deepEqual(w.started.map((s) => [s.tool, s.args, s.stdin]), ['show widget name', 'show widget size'].map((line) => ['case-compile/device-read.ts', ['--hub', 'http://127.0.0.1:9/mcp', '--booking', 'run_01bookingbookingbooking0', '--inventory', 'doc:doc:selected-inventory', '--device', 'dev0', '--line', line, '--out', join('device-reads', line.replaceAll(' ', '-') + '.txt'), '--bed', 'bed-a', '--wait', '540'], 'synthetic-token-1234\n']), 'the command with only optional parameters is asked for as its words alone; the token goes on standard input');
  const first = w.noteOf()!;
  for (const fact of ['dev0', 'show widget name', 'show widget size', 'is in device-reads: ', 'show-widget-name.txt', 'show-widget-size.txt']) assert.ok(first.includes(fact), fact);
});
test('a device read that cannot start never stops the dispatch', async () => {
  const w = await readWorld(() => { throw new Error('synthetic: the read could not be started'); });
  const step = await next(w.state, '重组 00', { ...gates(w.run), start: w.start });
  assert.deepEqual(step.actions.map((a) => a.label), ['编写 00'], 'the writer is dispatched all the same');
  assert.equal(w.noteOf(), null, 'nothing is said of reads that could not be started');
});

test('a case is told of the plans that passed on the device and use the commands its brief cites', async () => {
  await world(4);
  await writeReadBrief();
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const plan = (...lines: string[]) => JSON.stringify({ slots: { plan: [{ text: '合成的一句话', data: { blocks: [], steps: lines.map((line) => ({ object: 'dut0', method: 'cmd_config', args: [line], description: '合成的一句话' })) } }] } });
  for (const [k, device, lines] of [['01', false, ['widget name "q"', 'widget size 4']], ['02', true, ['widget name "r"', 'widget size 5', 'widget on']], ['03', true, ['widget on', 'widget off']]] as const) {
    await mkdir(join('cases', k, 'plan'), { recursive: true }); await writeFile(join('cases', k, 'plan', `${k}.json`), plan(...lines));
    const sibling = state.cases.find((c) => c.k === k)!; sibling.stage = 'ready'; sibling.device_passed = device;
  }
  const note = (await siblingReference(state, state.cases[0]!))!;
  const proved = (k: string): string => join('cases', k, 'proved', `${k}.json`), shown = (): string => readFileSync(proved('02'), 'utf8');
  const [one, two, three] = ['01', '02', '03'].map((k) => note.indexOf(proved(k)));
  assert.ok(two! >= 0 && one === -1, 'of two plans that share two commands, only the one that passed on the device is named');
  assert.equal(three, -1, 'a plan that shares no command is not named');
  assert.ok(shown().includes('widget name \\"r\\"') && !shown().includes('合成的一句话'), 'what is shown is what ran on the device, without a sentence of its writer');
  assert.equal(existsSync(proved('01')), false, 'nothing is written for a plan that is not named');
  // Under a new pack every carried plan waits for its audit while the first writers are sent out.
  for (const c of state.cases) if (c.stage === 'ready') c.stage = 'auditing';
  const early = (await siblingReference(state, state.cases[0]!))!;
  assert.ok(early.includes(proved('02')) && !early.includes(proved('01')));
  // The plan as its writer handed it in is what a writer has to write; one that names a tool of an earlier pack is not shown.
  const handedIn = (call: Record<string, unknown>) => writeFile(join('cases', '02', 'source', '02.json'), JSON.stringify({ schema: 'plan-ir@1', handling: 'handled', steps: [call] }));
  await mkdir(join('cases', '02', 'source'), { recursive: true });
  await handedIn({ object: 'dut0', method: 'cmd_config', args: ['widget on'] });
  assert.ok((await siblingReference(state, state.cases[0]!))!.includes(proved('02') + ' (2 in common)'));
  assert.ok(shown().includes('widget on') && !shown().includes('widget name'));
  await handedIn({ args: [], file: { path: '/tmp/a.py', tool: 'peer' } });
  await siblingReference(state, state.cases[0]!);
  assert.ok(shown().includes('widget name') && !shown().includes('/tmp/a.py'), 'then the plan that was sent is shown');
});


test('a written case is ready once check-plan, command check, and fidelity audit pass without re-running check-plan after fidelity-apply', async () => {
  await world(1);
  const t = tools(() => undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const c = state.cases[0]!; c.stage = 'writing'; c.attempts.write = 1;
  await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
  const done = await next(state, '编写 00', gates(t.run));
  assert.deepEqual(t.calls.slice(-4).map((x) => x.tool), ['case-compile/check-plan.ts', 'case-compile/cmd-verify-plumb.ts', 'case-compile/fidelity-plumb.ts', 'case-compile/fidelity-apply.ts']);
  assert.equal(t.calls.find((x) => x.tool === 'case-compile/cmd-verify-plumb.ts')!.stdin, 'synthetic-plumb-key\n');
  assert.deepEqual(done.ready, ['00']); assert.equal(done.all_done, true);
  await collect(state, 'plans');
});

test('a Hub answer longer than submit-records prints is read from the file it names (round 39: every answer was over 100 000 characters)', async () => {
  await world(2);
  const whole = accepted('n/r00').stdout;
  const t = tools((tool, args) => {
    if (tool !== 'submit-records.ts') return undefined;
    const answer = join(args[args.indexOf('--records') + 1]!, 'answer-1-1.txt');
    writeFileSync(answer, whole);
    return ok(`2 条重组后的用例已交给 Hub 核对\n${whole.slice(0, 40)}\nHub 答复共 ${whole.length} 字符，全文在 ${answer}，请分段读完\n`);
  });
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  state.cases[0]!.stage = 'recomposing'; state.cases[0]!.attempts.recompose = 1;
  await writeFile(join('records', '00.json'), '{}');
  const step = await next(state, '重组 00', gates(t.run));
  assert.deepEqual(step.actions.map((a) => a.label), ['重组 01', '编写 00']);
  assert.equal(state.cases[0]!.attempts.recompose, 1, 'no second recomposer for a record the Hub accepted');
});

test('a local record check that only cannot read a reference still sends the record to the Hub; a refuted record is not submitted', async () => {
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
  assert.deepEqual((await next(refused, '重组 00', gates(t.run))).actions, []);
  assert.equal(refused.cases[0]!.stage, 'stopped');
  assert.match(refused.cases[0]!.stopped!, /合成：本轮读不到的引用/);
  assert.equal(t.calls.filter((c) => c.tool === 'recompose/submit-records.ts').length, before, 'a refuted record is not submitted');
});

test('a legacy unbound receipt cannot establish the record of a stopped recomposition', async () => {
  await world(2);
  const t = tools((tool) => tool === 'submit-records.ts' ? accepted('n/r01') : undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const [stopped, other] = [state.cases[0]!, state.cases[1]!];
  stopped.stage = 'stopped'; stopped.attempts.recompose = 3; stopped.stopped = '用例重组 3 次仍未通过：Hub 核对这一条没有通过：Hub 的答复里没有机器可读部分';
  other.stage = 'recomposing'; other.attempts.recompose = 1;
  await writeFile(join('records', '00.json'), '{}'); await writeFile(join('records', '01.json'), '{}');
  await writeFile(join('records', 'answer-5-1.txt'), accepted('n/r00').stdout);
  // The earlier pack may also have saved a checked copy and a pending reason, without evidence of which bytes were sent.
  stopped.stage = 'recomposing';
  stopped.pending = 'Hub 暂时收不到这一条的重组记录：合成服务不可用';
  stopped.deferred_record = { sha256: createHash('sha256').update('{}').digest('hex') };
  await mkdir(join('records-submit', 'deferred'), { recursive: true });
  const frozen = join('records-submit', 'deferred', '00.json');
  await writeFile(frozen, '{}');
  const step = await next(state, '重组 01', gates(t.run));
  assert.deepEqual(step.actions.map((a) => a.label), ['编写 01']);
  assert.equal(stopped.stage, 'stopped'); assert.match(stopped.stopped!, /合成服务不可用/);
  assert.equal(readFileSync(frozen, 'utf8'), '{}');
  assert.equal(existsSync(join('records-accepted', '00.json')), false);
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


test('an unconfirmed hand-in is carried only with its receipt and the current late binding', async () => {
  for (const scenario of ['before later submission', 'after accepted later submission', 'after unconfirmed later submission'] as const) {
    await world(2);
    const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
    const c = state.cases[0]!, receipt = 'rec:' + 'a'.repeat(64), newer = 'rec:' + 'b'.repeat(64);
    const acceptedA = '供模型引用\n' + JSON.stringify({ ...JSON.parse(accepted('n/r00').stdout.split('供模型引用\n')[1]!), record: receipt });
    // In the last of the three the Hub is not to be reached when the binding is read for the first time.
    let down = true, bindingReads = 0;
    const unread = scenario === 'after unconfirmed later submission' ? 1 : 0;
    const t = tools((tool) => tool === 'submit-records.ts' ? (down || scenario === 'after unconfirmed later submission' ? bad('暂时不可用：Hub 暂时不可用（HTTP 503）。稍后重试同一请求。') : accepted('n/r01')) : undefined);
    const run: RunTool = async (skill, tool, args, stdin) => {
      if (tool !== 'refresh-late.ts' || args[args.indexOf('--index') + 1] !== '00' || !c.hand_in?.late_checked) return t.run(skill, tool, args, stdin);
      bindingReads++;
      if (bindingReads <= unread) return { code: SYSEXITS.EX_UNAVAILABLE, stdout: '', stderr: '暂时不可用：合成：Hub 没有应答。稍后重试。' };
      const currentReceipt = scenario === 'after accepted later submission' ? newer : receipt;
      const record = { test_case_identifier: { id: c.autoid }, status: 'pass' };
      const proof = { receipt, run: c.hand_in.run, record, record_sha256: recordSha256(record), late: true };
      const resolvedAt = '2026-12-21T00:00:00Z';
      const inputs = [{ slot: 'recomposition_result', run: c.hand_in.run, reference: currentReceipt }];
      const late = { schema: 'run-late@1', run: state.plan_run, resolved_at: resolvedAt, late: { inputs, refresh: null }, items: [
        { id: c.plan.item, late: currentReceipt === receipt ? { recomposition: proof } : { recomposition_waiting: { state: 'uncovered' } } },
      ] };
      await writeFile(join(state.plan_dir, 'late.json'), JSON.stringify(late));
      if (currentReceipt === receipt) {
        await writeFile(join(state.plan_dir, 'briefs', '00.md'), 'current brief');
        await mkdir(join(state.plan_dir, 'records'), { recursive: true });
        await writeFile(join(state.plan_dir, 'records', '00.json'), JSON.stringify(proof));
      }
      return ok(JSON.stringify({ run: state.plan_run, resolved_at: resolvedAt, inputs }));
    };
    const g = gates(run);
    assert.deepEqual((await resume(state, g)).actions.map(a => a.label), ['重组 00', '重组 01']);
    await writeFile(join('records', '00.json'), '{}');
    await writeFile(join('records', '01.json'), '{"record":"second"}');
    await mkdir('records-submit');
    await writeFile(join('records-submit', 'answer-1-1.txt'), acceptedA);
    const waiting = await next(state, '重组 00', g);
    assert.deepEqual([waiting.actions.length, c.attempts.recompose, c.stage], [0, 1, 'stopped']);
    assert.match(c.stopped!, /Hub 尚未确认收到这一条的重组记录：暂时不可用/);
    down = false;
    assert.deepEqual((await resume(state, g)).actions.map(a => a.label), ['重组 01']);
    const handIn = c.hand_in!, submitted = join(handIn.directory, c.recompose.index + '.json');
    assert.equal(handIn.run, state.recompose_run);
    await writeFile(join('records', '00.json'), '{"late":"changed"}');
    await writeFile(join('records', 'answer-5-1.txt'), acceptedA);
    assert.deepEqual((await resume(state, g)).actions.map(a => a.label), ['重组 01']);
    if (scenario === 'before later submission') {
      await writeFile(join(handIn.directory, 'answer-5-1.txt'), acceptedA);
      await writeFile(submitted, '{"mutated":"submitted copy"}');
      assert.deepEqual((await resume(state, g)).actions.map(a => a.label), ['重组 01']);
      await writeFile(submitted, '{}');
    }
    const other = await next(state, '重组 01', g);
    const submissions = t.calls.filter(call => call.tool === 'recompose/submit-records.ts');
    assert.equal(submissions.length, 2);
    const otherDir = submissions[1]!.args[submissions[1]!.args.indexOf('--records') + 1]!;
    if (scenario === 'before later submission') {
      assert.deepEqual(other.actions.map(a => a.label), ['编写 00', '编写 01']);
      assert.deepEqual(readdirSync(otherDir).filter(name => name.endsWith('.json')).sort(), ['00.json', '01.json']);
      assert.equal(bindingReads, 0, 'the prior receipt arrived before the next submission');
    } else {
      assert.deepEqual(other.actions.map(a => a.label), scenario === 'after accepted later submission' ? ['编写 01'] : []);
      assert.notEqual(otherDir, handIn.directory);
      assert.deepEqual(readdirSync(otherDir).filter(name => name.endsWith('.json')), ['01.json']);
      assert.equal(readFileSync(submitted, 'utf8'), '{}');
      await writeFile(join(otherDir, 'answer-5-1.txt'), acceptedA);
      await resume(state, g);
      assert.equal(bindingReads, 0, 'a receipt from another hand-in is not the receipt of this item');
      await writeFile(join(handIn.directory, 'answer-5-1.txt'), acceptedA);
      await writeFile(submitted, '{"mutated":"submitted copy"}');
      await resume(state, g);
      assert.equal(bindingReads, 0);
      assert.equal(existsSync(join('records-accepted', '00.json')), false);
      await writeFile(submitted, '{}');
      // A stale brief may be present although the item was omitted from the newest accepted result.
      await writeFile(join(state.plan_dir, 'briefs', '00.md'), 'stale brief');
      await mkdir(join(state.plan_dir, 'records'), { recursive: true });
      const record = join(state.plan_dir, 'records', '00.json');
      await mkdir(record);
      const invalid = structuredClone(state);
      await resume(invalid, g);
      assert.equal(invalid.cases[0]!.stage, 'stopped');
      assert.equal(bindingReads, 0);
      assert.equal(readFileSync(join(state.plan_dir, 'briefs', '00.md'), 'utf8'), 'stale brief');
      assert.deepEqual(readdirSync(record), []);
      await rm(record, { recursive: true });
      await writeFile(record, '{"record":"stale"}');
      if (unread) {
        await resume(state, g);
        assert.deepEqual([bindingReads, c.stage, c.stop_kind, c.hand_in!.late_checked], [1, 'stopped', 'record_unanswered', undefined], 'the case waits as it did');
        assert.deepEqual([existsSync(join(state.plan_dir, 'briefs', '00.md')), existsSync(record)], [false, false], 'and no old brief stands in for the one that the Hub has not given');
      }
      const back = await resume(state, g);
      assert.equal(bindingReads, unread + 1);
      if (scenario === 'after accepted later submission') {
        assert.deepEqual(back.actions.map(a => a.label), ['编写 01']);
        assert.equal(c.stage, 'stopped');
        assert.match(c.stopped!, /当前晚绑定未核实：当前晚绑定没有这条已受理的重组记录/);
        assert.equal(c.stop_kind, 'record_unverified', 'the Hub did take it');
        assert.equal(existsSync(join('records-accepted', '00.json')), false);
        const archived = readdirSync(join(state.plan_dir, 'briefs')).find(name => name.startsWith('00.md.before-late-check-'))!;
        assert.equal(readFileSync(join(state.plan_dir, 'briefs', archived), 'utf8'), 'stale brief');
      } else {
        assert.deepEqual(back.actions.map(a => a.label), ['编写 00']);
        assert.equal(readFileSync(join(state.plan_dir, 'briefs', '00.md'), 'utf8'), 'current brief');
      }
      await resume(state, g);
      assert.equal(bindingReads, unread + 1, 'no repeated late read after trying the binding once');
    }
    assert.equal(c.attempts.recompose, 1);
    assert.equal(readFileSync(join('records', '00.json'), 'utf8'), '{"late":"changed"}');
    if (scenario !== 'after accepted later submission') assert.equal(readFileSync(join('records-accepted', '00.json'), 'utf8'), '{}');
    assert.equal(t.calls.filter(call => call.tool === 'recompose/submit-records.ts').length, 2);
  }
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

test('the auditor of a plan reads in its task where a text the plan expects to be absent has stood, which address it puts on the other side of a network of the author, and which blocks are read again; the next plan of the case is told what its own check finds', async () => {
  await world(1);
  const seen = '"r1" stands in 2 of the 3 answers to "show widget log" that other cases of this compile got, most often in the line "rule r1 has been triggered".';
  let found: string[] | undefined = [seen], turned: string[] | undefined, again: string[] | undefined;
  const t = tools((tool) => tool === 'check-plan.ts' ? ok(JSON.stringify({ mode: 'plan', ok: true, problems: [], ...(found ? { absent_seen: found } : {}), ...(turned ? { turned_networks: turned } : {}), ...(again ? { read_again: again } : {}) })) : tool === 'fidelity-plumb.ts' ? bad('参数无效：1 条自动化用例的保真核对题面超过 Plumb 的 2400 token 上限') : undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model'), c = state.cases[0]!;
  const audited = async (): Promise<string[]> => {
    c.stage = 'writing'; c.audits = 0; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true;
    await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
    await mkdir(join('cases', '00', 'audit'), { recursive: true }); await writeFile(join('cases', '00', 'audit', '00.abcd1234.brief.json'), '{}');
    assert.deepEqual((await next(state, '编写 00', gates(t.run))).actions.map((a) => a.label), ['审计 00']);
    return t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts')!.args;
  };
  const first = await audited();
  assert.deepEqual([flagOf(first, '--note'), flagOf(first, '--rules')], [`Of texts that the plan expects to be absent: ${seen}`, 'plan-run']);
  found = undefined; turned = ["The plan has 198.51.100.0/24 in the place of the author's 192.0.2.0/24. The author's 192.0.2.9 lies inside 192.0.2.0/24, but 203.0.113.5, which stands in its place, lies outside 198.51.100.0/24."];
  assert.equal(flagOf(await audited(), '--note'), turned[0]);
  turned = undefined; again = ['The executor sends the command of block 3 again until one output has every text that has to be there.'];
  assert.equal(flagOf(await audited(), '--note'), again[0]);
  again = undefined;
  assert.ok(!(await audited()).includes('--note'));
});

test('a plan no fidelity brief can be made of stops with the tool\'s words; another failure also stops its case', async () => {
  await world(2);
  const said = '参数无效：author_step_refs 要写本条作者步骤的编号（重组记录里作者步骤的 id），这些不是：00.json（doc:00）：/steps/1/author_step_refs/1 写的是 "a5"；本条作者步骤编号：a2、a3';
  const t = tools((tool, args) => (tool === 'fidelity-plumb.ts' ? (args.join(' ').includes(join('cases', '00')) ? gateErr('invalid_parameters', said) : gateErr('not_found', '不存在：合成的运行目录读不到')) : undefined));
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  for (const c of state.cases) { c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true; await mkdir(join('cases', c.k, 'plan'), { recursive: true }); await writeFile(join('cases', c.k, 'plan', `${c.k}.json`), '{}'); }
  const step = await next(state, '编写 00', gates(t.run));
  assert.deepEqual([step.actions.map((a) => a.label), state.cases[0]!.stage, state.cases[0]!.attempts.write, step.stopped.length], [[], 'stopped', 1, 1]);
  assert.ok(state.cases[0]!.stopped!.includes(said));
  await next(state, '编写 01', gates(t.run));
  assert.equal(state.cases[1]!.stage, 'stopped');
  assert.match(state.cases[1]!.stopped!, /^场景保真审计没有做完（Plumb）：不存在：合成的运行目录读不到/);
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

test('a free place goes to a due audit before a case that waits for its writer: what is sent back is written again while the others are still written', async () => {
  await world(2);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model'), [waits, due] = state.cases as [CaseState, CaseState];
  state.width = 1;
  Object.assign(waits, { stage: 'accepted', record_accepted: true, attempts: { recompose: 1, write: 0 } });
  Object.assign(due, { stage: 'auditing', audit_waits: true, record_accepted: true, attempts: { recompose: 1, write: 1 } });
  await mkdir(join('cases', '01', 'audit'), { recursive: true }); await writeFile(join('cases', '01', 'audit', '01.aaaa1111.brief.json'), '{}');
  const step = await resume(state, gates(tools(() => undefined).run));
  assert.deepEqual([step.actions.map((a) => a.label), waits.stage, due.stage], [['审计 01'], 'accepted', 'auditing']);
});

test('an audit of a plan that does not run in this round waits for the writers; one of a plan that does run goes before them', async () => {
  await world(4);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model'), [rests, runs, waits, alsoRests] = state.cases as [CaseState, CaseState, CaseState, CaseState];
  for (const c of [rests, runs, alsoRests]) {
    Object.assign(c, { stage: 'auditing', audit_waits: true, record_accepted: true, attempts: { recompose: 1, write: 1 }, ...(c === runs ? {} : { device_passed: true, passed_before: 'returns-1' }) });
    await mkdir(join('cases', c.k, 'audit'), { recursive: true }); await writeFile(join('cases', c.k, 'audit', `${c.k}.aaaa1111.brief.json`), '{}');
  }
  Object.assign(waits, { stage: 'accepted', record_accepted: true, attempts: { recompose: 1, write: 0 } });
  state.width = 2;
  const step = await resume(state, gates(tools(() => undefined).run));
  assert.deepEqual([step.actions.map((a) => a.label), rests.audit_waits, alsoRests.audit_waits], [['审计 01', '编写 02'], true, true]);
  state.width = 3;
  await resume(state, gates(tools(() => undefined).run));
  assert.deepEqual([rests.audit_waits, alsoRests.audit_waits], [undefined, true], 'a place that is still free goes to them');
});

test('a plan in which two auditors hold a step changed is rewritten once with the reason and stops when two hold the next one changed too, and a ready plan is delivered as it was when it became ready', async () => {
  await world(1);
  // An auditor says first what holds and names what does not at the end: the note of a real one was cut there on 2026-12-23.
  const rationale = '合成理由：这一处照原文实现。'.repeat(140) + '预期说的转发结果没有断言体现', message = '审核没有放行测试步骤 a2：' + rationale;
  let changed = true;
  const t = tools((tool) => tool === 'fidelity-apply.ts' ? ok(JSON.stringify(changed ? { ready: false, merged: [{ file: '00.json', preserved: 3, changed: 1, unrealized: 0 }], attention: [{ file: '00.json', state: '未确认', message, english: 'The audit holds that the scenario of the author step a2 was changed: ' + rationale }], skipped: [], rows: [{ file: '00.json', n: 'a2', verdict: 'changed', step_indices: [1], rationale }] } : { ready: true, merged: [{ file: '00.json', preserved: 4, changed: 0, unrealized: 0 }], attention: [], skipped: [] })) : undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const c = state.cases[0]!; c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true;
  const audit = join('cases', '00', 'audit');
  /** Hands a plan in and answers for every auditor that is asked: what the last command said, and how many auditors there were. */
  const judged = async (plan: string) => {
    await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), plan);
    await rm(audit, { recursive: true, force: true }); await mkdir(audit); await writeFile(join(audit, '00.aaaa1111.brief.json'), '{}');
    let step = await next(state, '编写 00', gates(t.run)), audits = 0;
    for (; c.stage === 'auditing' && audits < 5; audits++) {
      assert.deepEqual([step.actions.map((a) => a.label), existsSync(join(audit, '00.aaaa1111.verdict.json'))], [['审计 00'], false], 'an auditor finds no verdict of another');
      await writeFile(join(audit, '00.aaaa1111.verdict.json'), '{}');
      step = await next(state, '审计 00', gates(t.run));
    }
    return { step, audits };
  };
  const back = await judged('{"plan":"first"}');
  assert.deepEqual([back.audits, back.step.actions.map((a) => a.label), back.step.ready, c.attempts.write, c.stopped], [2, ['编写 00'], [], 2, undefined]);
  const task = t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts')!.args;
  const note = task[task.indexOf('--note') + 1]!;
  assert.deepEqual([/An independent audit sent the plan of this case back/.test(note), note.split(rationale).length - 1], [true, 1], 'the whole reason, once where both auditors give the same');
  assert.match(c.review!.at(-1)!, /^第 1 版自动化用例没有通过审核，带着原因又写了一次（.*预期说的转发结果没有断言体现）$/);
  assert.match(c.review!.at(-2)!, /^审核认为第 1 版自动化用例发现不了设备的错误，又请了第二位审核（.*预期说的转发结果没有断言体现）$/);
  assert.ok(c.review!.every((line) => line.length < 1600) && c.audit_refusal!.endsWith(rationale), 'the note stands among others in the reply, so a long reason keeps its end there; the state has it whole');
  assert.equal(readFileSync(join('cases', '00', 'plan', '00.json'), 'utf8'), '{"plan":"first"}', 'the writer finds its plan as it was');
  const again = await judged('{"plan":"rewritten"}');
  assert.deepEqual([again.audits, again.step.actions.map((a) => a.label), again.step.ready, c.attempts.write], [2, [], [], 2]);
  assert.ok(c.stopped!.startsWith('场景保真审计没有通过：测试步骤 2（设备做错了，自动化用例也会通过）：合成理由：') && c.stopped!.endsWith('预期说的转发结果没有断言体现'), 'the words of the auditor, whole');
  assert.deepEqual(readdirSync(audit).sort(), ['00.aaaa1111.brief.json', '00.aaaa1111.first-audit.json', '00.aaaa1111.verdict.json'], 'both verdicts are kept');
  // A plan taken along from an earlier pack has had no writer yet.
  Object.assign(c, { stage: 'writing', attempts: { recompose: 1, write: 0 }, audits: 0 }); delete c.stopped; delete c.audit_rewrite; delete c.ran_sha256; delete c.draft_sha256;
  assert.equal((await judged('{"plan":"rewritten"}')).audits, 2);
  assert.match(c.review!.at(-1)!, /^沿用的自动化用例没有通过审核/);
  c.stage = 'writing';
  delete c.stopped; // Exercise the independent passing plan fixture below.
  changed = false;
  const done = await judged('{"plan":"second"}');
  assert.deepEqual([done.audits, done.step.ready], [1, ['00']], 'one auditor releases a plan');
  await writeFile(join('cases', '00', 'plan', '00.json'), '{"plan":"written over after it was ready"}');
  await collect(state, 'plans-late');
  assert.equal(readFileSync(join('plans-late', '00.json'), 'utf8'), '{"plan":"second"}');
});

test('the note of a rewrite after an audit, in this round or the next, has the whole reason both auditors give for every step that was sent back, and each sentence that holds for all of them once', async () => {
  await world(1);
  const ids = ['a2', 'a3', 'a4', 'a5'], adapted = { action: 'parameter_change', commands: ['widget name x'], adapted_text: '合成改写', equivalence_reason: '合成', equivalence_refs: [], load_bearing: false, conditions: [] };
  const record = { schema: 'recompose-record@2', test_case_identifier: { id: 'c' }, test_objective: { text: '合成意图', verbatim: true }, traceability: { source_atoms: [{ id: 'a1', kind: 'intent', text: '合成意图' }, ...ids.map((id) => ({ id, kind: 'action', text: `合成动作 ${id}` }))] }, preconditions: [], test_inputs: { actions: ids.map((id) => ({ atom_id: id, text: `合成动作 ${id}`, parameter_bindings: [], ...(id === 'a4' ? {} : { adaptation: adapted }) })) }, open_issues: [] };
  const data = { bucket: 'b', steps: ids.map((id) => ({ object: 'O', method: 'm', args: [`widget name ${id}`], keywords: {}, author_step_refs: [id] })), expects: [], blocks: [], replacements: [] };
  // Two adapted steps are changed, no step of the plan carries out the third, and the auditor forgot to say which one keeps the fourth. Both auditors find this, each in words of its own.
  const verdicts = ['甲', '乙'].map((who) => ([['a2', 'changed', [1]], ['a3', 'changed', [2]], ['a4', 'unrealized', []], ['a5', 'preserved', []]] as const).map(([n, verdict, step_indices]) => ({ n, verdict, step_indices, rationale: `${who}的合成理由 ${n}：${'前面的部分都成立。'.repeat(300)}${who}说不成立的在最后 ${n}` })));
  await mkdir('audited'); await writeFile('run.json', JSON.stringify({ run: OPEN.plan_run, items: [{ id: 'doc:1', fields: { recomposition: { record } } }] }));
  await writeFile(join('audited', '00.json'), JSON.stringify({ item: 'doc:1', handling: 'handled', slots: { plan: [{ data }] } }));
  const { briefs: [made] } = await buildFidelityBriefs({ run: '.', plans: 'audited', out: 'briefs' });
  const applied: ToolRun[] = [];
  for (const steps of verdicts) { await writeFile(String(made!.verdict), JSON.stringify({ steps, disclosure: '合成说明。' })); applied.push(ok(JSON.stringify(await applyFidelityBriefs({ run: '.', plans: 'audited', briefs: 'briefs' })))); }
  let audits = 0;
  const t = tools((tool) => (tool === 'fidelity-apply.ts' ? applied[audits++ % 2] : undefined)), state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model'), c = state.cases[0]!, audit = join('cases', '00', 'audit');
  await mkdir(join('cases', '00', 'plan'), { recursive: true });
  const audited = async (plan: string): Promise<void> => {
    await writeFile(join('cases', '00', 'plan', '00.json'), plan); await mkdir(audit); await writeFile(join(audit, '00.aaaa1111.brief.json'), '{}');
    Object.assign(c, { stage: 'auditing', audits: 1, record_accepted: true });
    for (const _ of verdicts) { await writeFile(join(audit, '00.aaaa1111.verdict.json'), '{}'); await next(state, '审计 00', gates(t.run)); }
  };
  c.attempts = { recompose: 1, write: 1 }; await audited('{"plan":"first"}');
  const first = flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts')!.args, '--note')!;
  await audited('{"plan":"second"}');
  assert.deepEqual([c.stop_kind, audits], ['audit_refused', 4]);
  for (const [which, note] of [['the rewrite', first], ['a later writer', c.carry!]] as const) {
    assertEnglish(note, which);
    assert.ok(note.includes('change what it names and keep the rest'), which);
    for (const row of verdicts.flatMap((rows) => rows.slice(0, 3))) assert.ok(note.includes(JSON.stringify(row.rationale)), `${which}: the whole reason ${row.rationale.slice(0, 10)}`);
    assert.doesNotMatch(note, /\ba5\b/, 'what the verdict itself lacks is nothing the writer can mend');
    // What is left without the quoted reasons and the sentences about one step holds for all of them.
    const general = note.replace(/"(?:[^"\\]|\\.)*"/g, '""').split(/(?<=[.;]) |\n/).filter((one) => !/\ba\d\b|reason of the audit/i.test(one));
    assert.deepEqual(general, [...new Set(general)], which);
    assert.ok(general.length > 1 && general.some((one) => one.startsWith('Add a step')), JSON.stringify(general));
  }
  // People are told of the first auditor of each plan, and of the second one where the plan went back to its writer.
  assert.equal(c.review!.length, 3);
  for (const [k, line] of c.review!.entries()) {
    for (const row of verdicts[k % 2]!.slice(0, 3)) assert.ok(line.includes(row.rationale.slice(-12)), `people read what fails in ${row.n}: ${line.slice(0, 60)}`);
    assert.ok(line.length < 1700, 'the reasons share the room of one note');
  }
});

// Of 25 sound plans one auditor sent three back in each of two trials, and both together one.
test('a plan is sent back only when a second auditor finds a counterexample too, and a verdict that cannot be used is asked for once more', async () => {
  const refusal = { ready: false, merged: [], skipped: [], attention: [{ file: '00.json', state: '未确认', message: '合成：审计判步骤 a2 改了场景' }], rows: [{ file: '00.json', n: 'a2', verdict: 'changed', step_indices: [1], rationale: '合成理由' }] };
  const broken = { ready: false, merged: [], skipped: [], attention: [{ file: '00.json', state: '未知', message: '合成：少一行判断' }] }, kept = { ready: true, merged: [], attention: [], skipped: [] };
  for (const [passed, answers, ends] of [[true, [refusal, kept], 'ready'], [true, [refusal, refusal], 'writing'], [false, [refusal, kept], 'ready'], [false, [refusal, refusal], 'writing'], [false, [refusal, broken], 'stopped'], [false, [broken, kept], 'ready'], [false, [broken, broken], 'stopped'], [true, [null, kept], 'ready'], [false, [null, null], 'stopped'], [false, [broken, refusal, kept], 'ready'], [false, [null, refusal, refusal], 'writing']] as const) {
    await world(1);
    let n = 0;
    const read = answers.filter((answer) => answer !== null), t = tools((tool) => (tool === 'fidelity-apply.ts' ? ok(JSON.stringify(read[n++])) : undefined)), state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model'), c = state.cases[0]!, audit = join('cases', '00', 'audit');
    Object.assign(c, { stage: 'auditing', audits: 1, attempts: { recompose: 1, write: 1 }, record_accepted: true, ...(passed ? { device_passed: true } : {}) });
    await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
    await mkdir(audit, { recursive: true }); await writeFile(join(audit, '00.aaaa1111.brief.json'), '{}');
    for (const [k, answer] of answers.entries()) {
      if (answer !== null) await writeFile(join(audit, '00.aaaa1111.verdict.json'), '{}');
      const step = await next(state, '审计 00', gates(t.run));
      if (k + 1 < answers.length) assert.deepEqual([step.actions.map((action) => action.label), readdirSync(audit).sort()], [['审计 00'], ['00.aaaa1111.brief.json', ...(answer === null ? [] : ['00.aaaa1111.first-audit.json'])]], 'a second auditor, who does not see the first verdict');
    }
    assert.deepEqual([c.stage, n], [ends, read.length], JSON.stringify([passed, c.stopped, c.review]));
  }
});

test('what an audit says of a plan is kept before the audit is moved aside: a command that is cut off after that leaves the case to its writer', async () => {
  await world(1);
  const refusal = { ready: false, merged: [], skipped: [], attention: [{ file: '00.json', state: '未确认', message: '合成：审计判步骤 a2 改了场景' }], rows: [{ file: '00.json', n: 'a2', verdict: 'changed', step_indices: [1], rationale: '合成理由' }] };
  let cut = true, saved: PipelineState | undefined;
  const t = tools((tool) => (tool === 'fidelity-apply.ts' ? ok(JSON.stringify(refusal)) : tool === 'task-brief.ts' && cut ? Promise.reject(new Error('合成：命令被停掉')) : undefined)), state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model'), audit = join('cases', '00', 'audit');
  Object.assign(state.cases[0]!, { stage: 'auditing', audits: 2, first_findings: 'a synthetic finding of the first auditor', attempts: { recompose: 1, write: 1 }, record_accepted: true });
  await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
  await mkdir(audit, { recursive: true }); await writeFile(join(audit, '00.aaaa1111.brief.json'), '{}'); await writeFile(join(audit, '00.aaaa1111.verdict.json'), '{}');
  await next(state, '审计 00', { ...gates(t.run), save: async () => { saved ??= structuredClone(state); } }).catch(() => undefined);
  assert.equal(existsSync(audit), false, 'the audit was moved aside before the command was cut off');
  cut = false;
  const again = await resume(saved!, gates(t.run));
  assert.deepEqual(again.actions.map((action) => action.label), ['编写 00']);
  assert.match(flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts')!.args, '--note')!, /An independent audit sent the plan of this case back/);
});

test('a judgment Plumb holds for review goes to a blind auditor, and to a second one before the plan goes back; a plan that had its rewrite stops where Plumb rejects it or both auditors hold changed', async () => {
  await world(1);
  const plumbVerdict = (action: string) => JSON.stringify({ steps: [{ n: 'a2', verdict: 'changed', step_indices: [1], rationale: '合成：Plumb 判改变', model_judgment: { choice: '改变', confidence: 0.91, gate: { action } } }, { n: 'a3', verdict: 'preserved', step_indices: [2], rationale: '合成' }] });
  let ready = false;
  const t = tools((tool) => tool === 'fidelity-apply.ts' ? ok(JSON.stringify(ready ? { ready: true, merged: [], attention: [], skipped: [] } : { ready: false, merged: [], attention: [{ file: '00.json', state: '未确认', message: '审核没有放行测试步骤 a2：合成理由' }], skipped: [] })) : undefined);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const c = state.cases[0]!; c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true; c.audit_rewrite = 0;
  const audit = join('cases', '00', 'audit');
  await mkdir(join('cases', '00', 'plan'), { recursive: true }); await writeFile(join('cases', '00', 'plan', '00.json'), '{}');
  await mkdir(audit, { recursive: true }); await writeFile(join(audit, '00.aaaa1111.brief.json'), '{}'); await writeFile(join(audit, '00.aaaa1111.verdict.json'), plumbVerdict('review'));
  const second = await next(state, '编写 00', gates(t.run));
  assert.deepEqual([second.actions.map((a) => [a.label, a.subagent_type]), c.attempts.write], [[['审计 00', 'case-fidelity:fidelity-auditor']], 1], 'a second opinion, not another writer');
  assert.deepEqual(readdirSync(audit).sort(), ['00.aaaa1111.brief.json', '00.aaaa1111.plumb-review.json'], 'the Plumb judgment is kept beside the brief');
  assert.equal(c.review![0], '第 1 版自动化用例里有 Plumb 拿不准的步骤，改由通用大模型审核');
  assert.equal((await readdir(join('cases', '00', 'audit'))).filter((name) => name.endsWith('.plumb-review.json')).length, 1, 'what Plumb had said is kept');
  await writeFile(join(audit, '00.aaaa1111.verdict.json'), JSON.stringify({ steps: [{ n: 'a2', verdict: 'changed', step_indices: [1], rationale: '合成：盲审也判改变' }] }));
  const other = await next(state, '审计 00', gates(t.run));
  assert.deepEqual([other.actions.map((a) => [a.label, a.subagent_type]), c.attempts.write], [[['审计 00', 'case-fidelity:fidelity-auditor']], 1], 'one auditor alone sends nothing back');
  assert.deepEqual(readdirSync(audit).sort(), ['00.aaaa1111.brief.json', '00.aaaa1111.first-audit.json', '00.aaaa1111.plumb-review.json'], 'the first verdict is kept too, under a name of its own');
  await writeFile(join(audit, '00.aaaa1111.verdict.json'), JSON.stringify({ steps: [{ n: 'a2', verdict: 'changed', step_indices: [1], rationale: '合成：第二位盲审也判改变' }] }));
  const back = await next(state, '审计 00', gates(t.run));
  assert.deepEqual([back.actions.map((a) => a.label), c.attempts.write], [[], 1]);
  assert.equal(c.stage, 'stopped');
  c.stage = 'writing'; c.audits = 0; delete c.stopped;
  await rm(audit, { recursive: true });
  await mkdir(audit, { recursive: true }); await writeFile(join(audit, '00.bbbb2222.brief.json'), '{}'); await writeFile(join(audit, '00.bbbb2222.verdict.json'), plumbVerdict('reject'));
  const rejected = await next(state, '编写 00', gates(t.run));
  assert.deepEqual([rejected.actions.map((a) => a.label), c.attempts.write], [[], 1]);
  assert.equal(c.stage, 'stopped');
  c.stage = 'writing'; c.audits = 0; delete c.stopped;
  await rm(audit, { recursive: true });
  await mkdir(audit, { recursive: true }); await writeFile(join(audit, '00.cccc3333.brief.json'), '{}'); await writeFile(join(audit, '00.cccc3333.verdict.json'), plumbVerdict('review'));
  assert.deepEqual((await next(state, '编写 00', gates(t.run))).actions.map((a) => a.label), ['审计 00']);
  await writeFile(join(audit, '00.cccc3333.verdict.json'), JSON.stringify({ steps: [{ n: 'a2', verdict: 'preserved', step_indices: [1], rationale: '合成：盲审判保住' }] }));
  ready = true;
  assert.deepEqual((await next(state, '审计 00', gates(t.run))).ready, ['00']);
  const collected = await collect(state, 'plans-reviewed');
  assert.deepEqual([collected.copied, collected.reviewed?.map((r) => [r.autoid, r.notes.length])], [1, [[c.autoid, 3]]], 'the final report can say where a second opinion was asked for: twice after Plumb, once after an auditor');
});

test('a label that is not the one this tool gave, or a case not at that stage, is refused without touching anything', async () => {
  await world(1);
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  const t = tools(() => undefined);
  await assert.rejects(next(state, '03', gates(t.run)), /形如“重组 03”/);
  await assert.rejects(next(state, '编写 00', gates(t.run)), /这一条现在是 queued/);
  // What only a writer hands back is taken with the label of one, and the option has one value.
  state.cases[0]!.stage = 'recomposing';
  await assert.rejects(next(state, '重组 00', gates(t.run), false, undefined, true), /--blocked 收到 --finished 重组 00，只适用于编写标签/);
  await assert.rejects(next(state, '重组 00', gates(t.run), false, undefined, false, true), /--used-up 收到 --finished 重组 00，只适用于编写标签/);
  await assert.rejects(next(state, '重组 00', gates(t.run), false, undefined, false, false, 'same'), /--lacking-check 收到 --finished 重组 00，只适用于编写标签/);
  // The executor of this run says nothing of its checks, so none can be named as lacking.
  state.cases[0]!.stage = 'writing';
  await assert.rejects(next(state, '编写 00', gates(t.run), false, undefined, true, false, 'same'), /--lacking-check 收到 same；这次编译的执行器没有的检查：无/);
  assert.equal(state.cases[0]!.stage, 'writing');
  assert.equal(t.calls.length, 0);
  const refused = await runPipe(['next', '--state', 'pipeline.json', '--finished', '编写 00', '--hub', 'http://127.0.0.1:9/mcp', '--blocked', 'no'], []);
  assert.match(refused.err, /--blocked 收到 no，只能写 yes/);
});

test('what a check, a gate, an audit or the Hub refuses goes to the next model in English, and people are told it in the words of the stop table', async () => {
  const refusedPlan = JSON.stringify({ mode: 'plan', ok: false, problems: [{ pointer: '/steps/0', message: 'a synthetic fault of the plan' }] });
  const gate = plumbGatePayloadError('invalid_parameters', SYSEXITS.EX_DATAERR, '参数无效：命令验证未通过（合成）。', '', 'Invalid parameters: 0.json /steps/0: a synthetic fault of a command.');
  const audited = ok(JSON.stringify({ ready: false, merged: [], skipped: [], attention: [{ file: '00.json', state: '未确认', message: '合成：审计判步骤 a2 改了场景', english: 'a synthetic finding of the audit' }], rows: [{ file: '00.json', n: 'a2', verdict: 'changed', step_indices: [1], rationale: '合成理由一' }, { file: '00.json', n: 'a3', verdict: 'unrealized', step_indices: [], rationale: '合成理由二' }, { file: '00.json', n: 'a4', verdict: 'preserved', step_indices: [2], rationale: '合成：保留了' }] }));
  const cases: Array<[string, (tool: string) => ToolRun | undefined, string, string, string]> = [
    ['check-plan.ts', () => ({ code: 1, stdout: refusedPlan, stderr: '' }), 'a synthetic fault of the plan', '第 1 版自动化用例没有写成，带着原因又写了一次（写好的自动化用例没有通过检查）', refusedPlan],
    ['cmd-verify-plumb.ts', () => gate, 'a synthetic fault of a command', '第 1 版自动化用例没有写成，带着原因又写了一次（写好的自动化用例没有通过检查）', '命令验证没有通过：参数无效：命令验证未通过（合成）。'],
    ['fidelity-apply.ts', () => audited, 'a synthetic finding of the audit', '第 1 版自动化用例没有通过审核，带着原因又写了一次（测试步骤 2：合成理由一；测试步骤 3（自动化用例里没有对应的步骤）：合成理由二）', '场景保真审计没有通过：测试步骤 2：合成理由一；测试步骤 3（自动化用例里没有对应的步骤）：合成理由二'],
    // The judgment service above says whether the plan keeps a step. An auditor looks for a counterexample, and it takes two of them.
    ['two auditors', () => audited, 'a synthetic finding of the audit', '第 1 版自动化用例没有通过审核，带着原因又写了一次（测试步骤 2（设备做错了，自动化用例也会通过）：合成理由一；测试步骤 3（自动化用例里没有对应的步骤）：合成理由二）', '场景保真审计没有通过：测试步骤 2（设备做错了，自动化用例也会通过）：合成理由一；测试步骤 3（自动化用例里没有对应的步骤）：合成理由二'],
  ];
  for (const [which, answer, told, note, kept] of cases) {
    await world(1);
    const auditors = which === 'two auditors' ? 2 : 0, audit = join('cases', '00', 'audit');
    const t = tools((tool) => { if (auditors && tool === 'fidelity-plumb.ts') writeFileSync(join(audit, '00.aaaa1111.brief.json'), '{}'); return tool === (auditors ? 'fidelity-apply.ts' : which) ? answer(tool) : undefined; });
    const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model'), c = state.cases[0]!;
    c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true;
    await mkdir(join('cases', '00', 'plan'), { recursive: true });
    for (const version of ['first', 'second']) {
      await writeFile(join('cases', '00', 'plan', '00.json'), JSON.stringify({ plan: version }));
      await next(state, '编写 00', gates(t.run));
      for (let n = 0; n < auditors; n++) { await writeFile(join(audit, '00.aaaa1111.verdict.json'), '{}'); await next(state, '审计 00', gates(t.run)); }
      if (version === 'second') break;
      const task = t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts')!.args, text = task[task.indexOf('--note') + 1];
      assertEnglish(text, which); assert.ok(text.includes(told), `${told} in ${text}`);
      assert.ok(c.review!.includes(note), `${note} in ${c.review!.join(' | ')}`);
    }
    assert.equal(c.stage, 'stopped'); assert.ok(c.stopped!.startsWith(kept), c.stopped); assertEnglish(c.carry, which);
    assert.doesNotMatch(c.review!.join(), /synthetic|auditor|Invalid|Hub check/, 'nothing a tool says in English is in what the reply shows');
  }

  await world(1);
  let hub: ToolRun | undefined;
  const t = tools((tool) => (tool === 'check-record.ts' && !hub ? { code: 1, stdout: JSON.stringify({ ok: false, problems: [{ pointer: '/test_inputs', message: 'a synthetic fault of the record', verdict: 'fail' }] }), stderr: '' } : tool === 'submit-records.ts' ? hub : undefined));
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model'), c = state.cases[0]!;
  c.stage = 'recomposing'; c.attempts.recompose = 1; await writeFile(join('records', '00.json'), '{}');
  await next(state, '重组 00', gates(t.run));
  assert.deepEqual([c.stage, c.stop_kind], ['stopped', 'record_refused']); assert.doesNotMatch(c.stopped!, /[\u4e00-\u9fff]/, 'the words of the self-check as they are');
  assertEnglish(c.carry); assert.ok(c.carry.includes('a synthetic fault of the record'));
  hub = ok(`合成答复\n供模型引用\n${JSON.stringify({ call_result: 'error', acceptance: 'not_accepted', errors: [{ code: 'SUBMISSION_SCHEMA_VIOLATION', message: 'a synthetic fault of the hand-in' }] })}`);
  Object.assign(c, { stage: 'recomposing' }); delete c.stopped;
  await next(state, '重组 00', gates(t.run));
  assert.match(c.stopped!, /^Hub 检查这一条没有通过：/); assertEnglish(c.carry); assert.match(c.carry, /^Hub check failed: the hand-in as a whole was not accepted: a synthetic fault of the hand-in/);
  hub = { code: 1, stdout: '', stderr: '暂时不可用：合成的停机。' };
  Object.assign(c, { stage: 'recomposing' }); delete c.stopped;
  await next(state, '重组 00', gates(t.run));
  assert.match(c.stopped!, /^Hub 尚未确认收到这一条的重组记录：/); assertEnglish(c.carry);
  hub = ok(`Submitted 1 recomposed record to Hub\n供模型引用\n${JSON.stringify({ call_result: 'ok', acceptance: 'accepted', result: { run: 'run_01anotheranotheranother0', partitions: { accepted: [] } } })}`);
  Object.assign(c, { stage: 'recomposing' }); delete c.stopped;
  await next(state, '重组 00', gates(t.run));
  assert.equal(c.stopped, 'Hub 尚未确认收到这一条的重组记录：它的答复里没有这次提交的结果', 'and not the report of the tool');
});

test('a hand-in the Hub has not confirmed says why: what the tool failed with, or the words of the Hub; only an answer about another run says that it has no result', async () => {
  const head = 'Hub 尚未确认收到这一条的重组记录：', refused = '无权限：Hub 答复 401：未认证，令牌已停用。检查本次调用身份及该对象的读取授权，再按原请求读取。', words = '无权限：当前账户未获授权使用工作流“用例重组”。请联系管理员为该账户或所在团队分配此工作流。';
  const other = `供模型引用\n${JSON.stringify({ call_result: 'ok', acceptance: 'accepted', result: { run: 'run_01anotheranotheranother0', partitions: { accepted: [] } } })}`;
  const reported = (said: string, code = 1): ToolRun => ({ code, stdout: `Submitted 2 recomposed records to Hub\n${said}\n全文在 records-submit/answer-1-2.txt\n`, stderr: '' });
  for (const [answer, why] of [[bad(refused + '\n'), refused], [reported(words), words], [reported(other, 0), '它的答复里没有这次提交的结果'], [bad(''), '没有输出']] as const) {
    // A record made just now stops its case; one taken along to a new run waits, and the workflow shows the reason to the user when the loop ends.
    for (const taken of [false, true]) {
      await world(1);
      const t = tools((tool) => (tool === 'submit-records.ts' ? answer : undefined)), state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model'), c = state.cases[0]!;
      Object.assign(c, { stage: 'recomposing', attempts: { recompose: 1, write: 0 }, ...(taken ? { after_record: { taken: true } } : {}) });
      await writeFile(join('records', '00.json'), '{}');
      const step = await next(state, '重组 00', gates(t.run));
      assert.deepEqual([c.stage, taken ? step.unanswered : c.stopped], taken ? ['recomposing', [{ label: '重组 00', reason: head + why }]] : ['stopped', head + why]);
    }
  }
});

test('the record status is read from the answer partitions, and a refused submission says so in the Hub words', () => {
  assert.deepEqual(recordStatus(null, 'x'), { satisfied: false, judged: false, seen: 'Hub 的答复里没有机器可读部分', english: 'the answer of the Hub has no machine-readable part' });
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
      const carried = state.cases.filter((c) => !again.includes(c.autoid) && existsSync(join(at('--source-plans'), `${c.k}.json`)) && !uncarried.includes(c.k)).map((c) => { const file = join(at('--plans'), `${c.k}.json`), from = readFileSync(join(at('--source-plans'), `${c.k}.json`), 'utf8'), text = from.includes('"slots"') ? from : `{"plan":"${c.k} carried"}`; writeFileSync(file, text); return { autoid: c.autoid, file, sha256: createHash('sha256').update(text).digest('hex') }; });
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
  assert.deepEqual([step.round, step.carried, step.reworked, step.actions.map((a) => a.label)], [2, ['02'], ['01'], ['编写 01']], 'the case that ended the run is written again; the one never reached is carried, its plan was not shown wrong; the one that passed is not run again');
  assert.deepEqual([state.plan_run, state.plan_dir, state.plan_history], [NEXT_PLAN, join('rework-2', 'plan-run'), [{ run: OPEN.plan_run, dir: 'plan-run' }]]);
  assert.match(step.message, /^第 2 轮重新编写：新开脚本编写运行 run_01planplanplanplanplan01（rework-2[\\/]open-compile\.json），1 条没通过的带着上一轮自动化用例和设备输出重新编写，1 条已经通过的这一轮不再执行，留到最后整份验证，1 条没有得出结论的原样再执行。等待启动 1 个子代理/);
  assert.equal(state.open, join('rework-2', 'open-compile.json'));
  const downloaded = t.calls.filter((c) => c.tool === 'case-compile/download-run.ts');
  assert.deepEqual(downloaded.map((c) => c.args.slice(c.args.indexOf('--run'))), [['--run', NEXT_PLAN, '--out', join('rework-2', 'plan-run'), '--history-reuse', 'history']]);
  const opened = t.calls.find((c) => c.tool === 'case-compile/open-compile.ts')!;
  assert.deepEqual([opened.args.slice(opened.args.indexOf('--subject')), opened.stdin], [['--subject', 'agile:mindmap:900001', '--product', 'widget', '--build', 'Fixture_Build_A', '--booking', 'run_01bookingbookingbooking0', '--contract', OTHER_BED_DOCS.contract, '--inventory', OTHER_BED_DOCS.inventory, '--profile', OTHER_BED_DOCS.profile, '--exclude', state.cases[0]!.autoid, '--recompose-run', OPEN.recompose_run, '--recompose-record', OPENED.recompose_record, '--out', join('rework-2', 'open-compile.json')], 'synthetic-token-1234\nsynthetic-plumb-key\n%JEV_API_KEY%\n'], 'the same mind map, build, booking and recompose run, and the three stdin lines: the Plumb key of a Plumb compile, the placeholder where a Jev key would be');
  const task = t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts').at(-1)!.args, at = (name: string) => task[task.indexOf(name) + 1];
  assert.deepEqual([at('--round'), at('--prior-plans'), at('--prior-returns'), at('--prior-notes'), at('--run'), at('--brief'), at('--task-file')], ['2', join('rework-2', 'prior-plans'), 'returns-1', 'notes', join('rework-2', 'plan-run'), join('rework-2', 'plan-run', 'briefs', '01.md'), join('tasks', 'write', '01-r2-1.md')]);
  assert.match(at('--note')!, /^Its last run on the devices did not pass \(verdict: inconc\)/);
  assert.equal(at('--held'), 'ran');
  assert.deepEqual([readFileSync(join('cases', '00', 'ready', '00.json'), 'utf8'), state.cases.map((c) => [c.device_rounds ?? 0, c.passed_in])], ['{"plan":"00 round 1"}', [[0, 'returns-1'], [1, undefined], [0, undefined]]], 'a round is used by a case that did not pass in it');
  assert.deepEqual(JSON.parse(readFileSync(join('rework-2', 'prior-plans', '01.json'), 'utf8')), { plan: '01 round 1', plan_run: OPEN.plan_run });
  await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"01 round 2"}');
  const written = await next(state, '编写 01', gates(t.run));
  assert.deepEqual(written.ready, ['00', '01', '02']);
  assert.deepEqual(written.ready, ['00', '01', '02']);
  const check = t.calls.filter((c) => c.tool === 'case-compile/check-plan.ts').at(-1)!.args;
  assert.equal(check[check.indexOf('--run') + 1], join('rework-2', 'plan-run'), 'the gates run against the new plan run');
  await collect(state, 'plans-2');
  assert.deepEqual(readdirSync('plans-2').sort().map((name) => readFileSync(join('plans-2', name), 'utf8')), ['{"plan":"01 round 2"}', '{"plan":"02 carried"}'], 'the round runs what has not passed');
});

test('after a round in batches the plan that ran is stamped with the run its batch was judged in, the run its job names, so that the brief of the next round takes the pair', async () => {
  const B1 = 'run_01batchbatchbatchbatch01', B2 = 'run_01batchbatchbatchbatch02', M1 = 'run_01mergemergemergemerge01', M2 = 'run_01mergemergemergemerge02';
  const { state, t } = await afterDevice(([a, b]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'pass' }]);
  const [, , third] = state.cases, ran = JSON.stringify({ item: third!.plan.item, handling: 'handled', slots: { plan: [{ text: '合成计划', data: { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [{ object: 'dut0', method: 'exec', args: ['widget host apply'], keywords: {}, description: '一步' }] } }] } });
  for (const dir of ['ready', 'plan']) await writeFile(join('cases', third!.k, dir, `${third!.k}.json`), ran);
  const index = (run: string, planRun: string, rows: unknown[]) => JSON.stringify({ schema: 'device-returns@1', run, jobs: [{ outcome: 'effective', plan_run: planRun, rows }] });
  await writeFile(join('returns-1', 'index.json'), index(M1, B1, state.cases.slice(0, 2).map((c) => ({ item: c.autoid, verdict: 'pass' }))));
  await mkdir('returns-1-b2'); await writeFile(join('returns-1-b2', 'index.json'), index(M2, B2, [{ item: third!.autoid, verdict: 'fail', sessions: {} }]));
  for (const [dir, batch, planRun, mergeRun] of [['merge-1', 1, B1, M1], ['merge-1-b2', 2, B2, M2]] as const) { await mkdir(dir); await writeFile(join(dir, 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: OPEN.plan_run, batch, batch_plan_run: planRun, merge_run: mergeRun })); }
  const step = await rework(state, OPENED, 'returns-1', 'notes', gates(t.run));
  assert.deepEqual([step.reworked, step.carried], [[third!.k], []]);
  const stamped = JSON.parse(readFileSync(join('rework-2', 'prior-plans', `${third!.k}.json`), 'utf8')) as Record<string, unknown>;
  assert.equal(stamped.plan_run, B2, 'the plan run of the batch the case ran in, by the merge record');
  // the pair as the brief tool checks it: the job of the batch names the same run; the compile\'s own plan run would be refused as another run\'s
  const ids = buildCaseIdSet(third!.autoid, { id: third!.plan.item, fields: { autoid: third!.autoid } }), returnsIndex = JSON.parse(readFileSync(join('returns-1-b2', 'index.json'), 'utf8')) as Record<string, unknown>;
  const evidence = (plan: unknown) => extractCaseDeviceEvidence({ round: 1, returnsIndex, caseIds: ids, sessionTexts: new Map(), logText: null, logPath: null, priorPlan: parsePriorPlanSnapshot(plan, ids) });
  assert.ok(evidence(stamped));
  assert.throws(() => evidence({ ...stamped, plan_run: OPEN.plan_run }), /plan_run mismatch/);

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
  assert.equal(expandText(handed).text, JSON.stringify({ ...JSON.parse(ran), plan_run: OPEN.plan_run }, null, 2) + '\n', 'it expands back to the plan that ran, byte for byte');
  assert.equal(readFileSync(join('rework-2', 'source-plans', '01.json'), 'utf8'), ran, 'the source copy is the plan as it ran');
  assert.equal(readFileSync(join('cases', '01', 'ready', '01.json'), 'utf8'), ran, 'and so is the ready copy');
  for (const k of ['00', '02']) {
    assert.equal(existsSync(join('rework-2', 'source-plans', `${k}.json`)), false, 'a case that passed is not in the run of the round');
    assert.equal(readFileSync(join('cases', k, 'ready', `${k}.json`), 'utf8'), `{"plan":"${k} round 1"}`);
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
  assert.equal(expandText(handed).text, JSON.stringify({ ...JSON.parse(ran), plan_run: OPEN.plan_run }, null, 2) + '\n');
  assert.equal(readFileSync(join('rework-2', 'source-plans', '01.json'), 'utf8'), ran, 'the source copy keeps its bytes');
});

test('a plan that cannot be proved to expand back to its own bytes is handed to the writer as the bytes it has', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  const right = expandText('{{domain:200|pfx|sfx}}').text;
  const ran = plansWith([right, right], '一步，占位 {{name:10}} 写在说明里');
  await writeFile(join('cases', '01', 'ready', '01.json'), ran);
  await rework(state, OPENED, 'returns-1', 'notes', gates(t.run));
  assert.equal(readFileSync(join('rework-2', 'prior-plans', '01.json'), 'utf8'), JSON.stringify({ ...JSON.parse(ran), plan_run: OPEN.plan_run }, null, 2) + '\n', 'the placeholder the plan holds would expand to another text, so nothing is collapsed');
});

test('a reworked case whose task cannot be generated stops with the tool\'s words; the others are dispatched and the round is kept', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'fail' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  await writeFile(join('notes', '00.json'), '{}');
  const run: RunTool = async (skill, tool, args, stdin) => {
    if (tool === 'task-brief.ts' && args[args.indexOf('--case') + 1] === state.cases[0]!.autoid) return bad('参数无效：--prior-notes 文件 notes/00.json 缺少 cases 或失败分析字段（judged/remedy）。');
    return t.run(skill, tool, args, stdin);
  };
  const step = await rework(state, OPENED, 'returns-1', 'notes', gates(run));
  assert.deepEqual([step.reworked, step.actions.map((a) => a.label), step.carried], [['00', '01'], ['编写 01'], []], 'the case whose task was generated is dispatched');
  assert.deepEqual(step.stopped.map((row) => row.label.slice(0, 2)), ['00']);
  assert.match(step.stopped[0]!.reason, /^第 2 轮的编写任务没有生成：生成编写任务失败（.*）：参数无效：--prior-notes 文件 notes\/00\.json 缺少 cases 或失败分析字段/);
  assert.deepEqual([state.plan_run, state.cases.map((c) => c.stage)], [NEXT_PLAN, ['stopped', 'writing', 'ready']], 'the new run and what was carried are kept');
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
  assert.match(note, /Its last run on the devices did not pass \(verdict: fail\)\. Plan check observations: 主机命令访问 192\.0\.2\.70；本条的设备命令里没有出现这个地址/);
});

test('a rework round whose carry refuses leaves nothing behind, and the saved state opens it again', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  const saved = structuredClone(state);
  let carries = 0;
  const run: RunTool = async (skill, tool, args, stdin) => (tool === 'carry-plans.ts' && ++carries === 1 ? bad('参数无效：合成的结转拒绝。') : t.run(skill, tool, args, stdin));
  await assert.rejects(rework(state, OPENED, 'returns-1', 'notes', gates(run)), /沿用没有做成：参数无效：合成的结转拒绝/);
  assert.equal(existsSync('rework-2'), false, 'the half-opened round is removed');
  const again = await rework(saved, OPENED, 'returns-1', 'notes', gates(run));
  assert.deepEqual([again.round, again.reworked, again.carried, saved.plan_run, saved.open], [2, ['01'], [], 'run_01planplanplanplanplan02', join('rework-2', 'open-compile.json')], 'the second open is a plan run of its own');
});

test('a job that was not dispatched is no device round; a round all cases passed needs no rework', async () => {
  const none = await afterDevice(() => []);
  await writeFile(join('returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'not_dispatched', missing_facts: [{ fact: '该床尚未恢复，不能派发：合成原因' }], rows: [] }] }));
  await assert.rejects(rework(none.state, OPENED, 'returns-1', undefined, gates(none.t.run)), /returns-1 里没有一轮测试执行的结果：这次测试执行没有发到设备（该床尚未恢复，不能派发：合成原因），不算一轮测试执行，也不重新编写/);
  assert.equal(none.t.calls.length, 0, 'nothing is opened');
  const passed = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })));
  const all = await rework(passed.state, OPENED, 'returns-1', undefined, gates(passed.t.run));
  assert.deepEqual([all.actions.length, all.reworked, passed.t.calls.length, passed.state.plan_run], [0, [], 0, OPEN.plan_run]);
  assert.match(all.message, /^这一轮测试执行 3 条全部通过，没有要重新编写的$/, 'the closing step is named');
});

test('a case whose run came to no conclusion runs again with the plan it has, also where all the others passed: no writer is asked, none of its rounds is used, and it leaves after three such runs', async () => {
  const silent = [{ verdict: 'inconc', report_check: { resolved: false } }, { verdict: 'none', not_executed: { aborted_by: { item: 'another', step: 2 } }, report_check: { resolved: false } }];
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, ...silent[0] }, { item: c, ...silent[1] }]);
  const [a, b, c] = state.cases as [CaseState, CaseState, CaseState];
  const step = await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
  assert.deepEqual([step.reworked, step.carried, step.actions.length, state.volume, state.open], [[], ['01', '02'], 0, undefined, join('rework-2', 'open-compile.json')]);
  assert.match(step.message, /^没有要重新编写的，没有得出结论的再执行一次：新开脚本编写运行 run_01planplanplanplanplan01（rework-2[\\/]open-compile\.json），1 条已经通过的这一轮不再执行，留到最后整份验证，2 条没有得出结论的原样再执行。就绪 3 条$/);
  assert.equal(flagOf(openCalls(t.calls)[0]!, '--exclude'), a.autoid, 'what passed waits for the run for delivery');
  assert.deepEqual([a, b, c].map((row) => [row.stage, row.passed_in, row.unsettled_rounds ?? 0, row.device_rounds ?? 0]), [['ready', 'returns-1', 0, 0], ['ready', undefined, 1, 0], ['ready', undefined, 1, 0]]);
  assert.equal(state.rounds, 1, 'the round that a pass came back from; the next one that judges nothing is none');

  // The second run judges one of the two. The other runs a third time, alone, and leaves after that. The run for delivery has the others.
  const again = async (rows: unknown[]) => { const dir = join(dirname(state.plan_dir), 'returns-1'); await returned(dir, rows); return rework(state, writtenOpen(state), dir, undefined, gates(t.run)); };
  await again([{ item: b.autoid, verdict: 'pass' }, { item: c.autoid, ...silent[0] }]);
  assert.deepEqual([b.passed_in, b.unsettled_rounds, c.unsettled_rounds, state.volume], [join('rework-2', 'returns-1'), undefined, 2, undefined]);
  const last = await again([{ item: c.autoid, ...silent[0] }]);
  assert.deepEqual([c.stage, c.unsettled_rounds, c.device_rounds, last.gave_up.length, state.volume], ['excluded', 3, undefined, 1, { n: 1 }]);
  assert.match(c.excluded!, /^同一份自动化用例 3 次测试执行都没有得出结论/);
  assert.equal(t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts').length, 0);
  const verified = await again([a, b].map((row) => ({ item: row.autoid, verdict: 'pass' })));
  assert.match(verified.message, /^交付用的自动化用例 Excel 整份测试执行正确：2 条在同一次测试执行里逐条正确（另有 1 条不放进这份 Excel）$/, 'what is not delivered is counted');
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
  assert.deepEqual([step.carried, step.reworked], [[], ['02']]);
  assert.equal(state.cases[1]!.stage, 'excluded');
  assert.match(state.cases[1]!.excluded ?? '', /合成：工程师身份未核实/);
  const opened = t.calls.find((call) => call.tool === 'case-compile/open-compile.ts')!.args;
  assert.equal(opened[opened.indexOf('--exclude') + 1], [b, a].join(','));
});

test('a case that failed in its batch before the rest of the batch was opened anew leaves for its own reason where that rest is not sent, and the rest for the reason of the dispatch', async () => {
  const { state, t } = await afterDevice(([a]) => [{ item: a, verdict: 'fail' }]), [a, b, c] = state.cases as [CaseState, CaseState, CaseState];
  Object.assign(a, { failed_in: 'returns-1', device_rounds: 2 });
  const round = 'reopen-1', openBatched = { ...OPENED, batches: [{ batch: 1, cases: [a.autoid, b.autoid] }, { batch: 2, cases: [c.autoid] }] };
  mkdirSync(round); renameSync('plan-run', join(round, 'plan-run')); state.plan_dir = join(round, 'plan-run');
  await mkdir(join(round, 'returns-1'));
  await writeFile(join(round, 'returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'not_dispatched', ended: 'done', missing_facts: [{ fact: '合成：工程师身份未核实' }], rows: [] }] }));
  await returned(join(round, 'returns-1-b2'), [{ item: c.autoid, verdict: 'pass' }]);
  await rework(state, openBatched, join(round, 'returns-1-b2'), undefined, gates(t.run));
  assert.deepEqual([a.excluded, b.excluded, c.stage], ['模型未找到解决方案：测试执行 3 轮仍未通过（最后一轮判定：未通过）', '测试执行没有发到设备（合成：工程师身份未核实）', 'ready']);
});

test('a case that used its last round leaves the delivery volume, which is opened by code: the others are carried as they are, collected alone and verified as one workbook', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  state.cases[1]!.device_rounds = 2;
  const [a, b, c] = state.cases.map((row) => row.autoid);
  const ended = await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
  assert.deepEqual([ended.gave_up.map((g) => g.label.slice(0, 2)), ended.actions.length, ended.carried, ended.all_done], [['01'], 0, ['00', '02'], true]);
  assert.deepEqual(state.cases.map((row) => [row.stage, row.excluded]), [['ready', undefined], ['excluded', '模型未找到解决方案：测试执行 3 轮仍未通过（最后一轮判定：未通过）'], ['ready', undefined]]);
  assert.deepEqual([state.volume, state.plan_run, state.plan_dir, state.cases.map((row) => row.device_rounds ?? 0)], [{ n: 1 }, NEXT_PLAN, join('deliver-1', 'plan-run'), [0, 3, 0]]);
  assert.equal(state.open, join('deliver-1', 'open-compile.json'));
  assert.match(ended.message, /^第 1 次交付用的测试执行：1 条不放进自动化用例 Excel（01），2 条已原样沿用到新开的脚本编写运行 run_01planplanplanplanplan01（deliver-1[\\/]open-compile\.json）。就绪 2 条，1 条不放进自动化用例 Excel$/);
  assert.deepEqual(ended.excluded, [{ label: `01 ${b}`, reason: '模型未找到解决方案：测试执行 3 轮仍未通过（最后一轮判定：未通过）' }]);
  const opened = t.calls.find((call) => call.tool === 'case-compile/open-compile.ts')!.args;
  assert.deepEqual(opened.slice(opened.indexOf('--exclude'), opened.indexOf('--exclude') + 2), ['--exclude', b], 'the new plan run is opened without the case that did not pass');
  const carry = t.calls.find((call) => call.tool === 'case-compile/carry-plans.ts')!.args;
  assert.deepEqual(carry, ['--source', 'plan-run', '--target', join('deliver-1', 'plan-run'), '--plans', join('deliver-1', 'carried'), '--source-plans', join('deliver-1', 'source-plans'), '--exclude', b], 'no briefs options: each plan carries its own fidelity judgment');
  assert.deepEqual(readdirSync(join('deliver-1', 'source-plans')).sort(), ['00.json', '02.json']);
  const download = t.calls.find((call) => call.tool === 'case-compile/download-run.ts')!.args;
  assert.deepEqual(download.slice(-2), ['--history-reuse', 'history'], 'the history of the compile is reused, the Hub is not asked again');
  assert.equal(t.calls.some((call) => call.tool === 'case-compile/task-brief.ts'), false, 'nothing is written again');
  const collected = await collect(state, 'plans-v1');
  assert.deepEqual([collected.copied, collected.excluded, readdirSync('plans-v1').sort()], [2, [{ autoid: b, reason: '模型未找到解决方案：测试执行 3 轮仍未通过（最后一轮判定：未通过）' }], ['00.json', '02.json']]);
  await returned('returns-2', [{ item: a, verdict: 'pass' }, { item: c, verdict: 'pass' }]);
  const calls = t.calls.length;
  const verified = await rework(state, { ...OPENED, plan_run: NEXT_PLAN }, 'returns-2', undefined, gates(t.run));
  assert.match(verified.message, /^交付用的自动化用例 Excel 整份测试执行正确：2 条在同一次测试执行里逐条正确（另有 1 条不放进这份 Excel）$/);
  assert.deepEqual([state.volume, t.calls.length, state.cases.map((row) => row.device_rounds ?? 0), verified.actions.length], [{ n: 1, result: 'passed' }, calls, [0, 3, 0], 0]);
  await assert.rejects(rework(state, { ...OPENED, plan_run: NEXT_PLAN }, 'returns-2', undefined, gates(t.run)), /交付用的自动化用例 Excel 已经整份测试执行正确，不再重新编写/);
});

test('a case that used its last round leaves alone: a case that failed beside it and has rounds left is written again, and the volume is opened when none is left to write', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'fail' }]);
  state.cases[1]!.device_rounds = 2;
  const [a, b, c] = state.cases.map((row) => row.autoid), why = '模型未找到解决方案：测试执行 3 轮仍未通过（最后一轮判定：未通过）';
  const again = await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
  assert.deepEqual([again.reworked, again.carried, again.gave_up], [['02'], [], [{ label: `01 ${b}`, reason: why }]]);
  assert.deepEqual(state.cases.map((row) => [row.stage, row.excluded]), [['ready', undefined], ['excluded', why], ['writing', undefined]]);
  assert.equal(state.volume, undefined, 'the delivery volume waits for the rounds the others have left');
  assert.match(again.message, /1 条用完 3 轮（01），不再重新编写/);
  const opened = t.calls.find((call) => call.tool === 'case-compile/open-compile.ts')!.args;
  assert.equal(opened[opened.indexOf('--exclude') + 1], [b, a].join(','));
  Object.assign(state.cases[2]!, { stage: 'ready' });
  await returned('returns-2', [{ item: c, verdict: 'pass' }]);
  const both = await rework(state, { ...OPENED, plan_run: NEXT_PLAN }, 'returns-2', undefined, gates(t.run));
  assert.match(both.message, /^第 1 次交付用的测试执行：2 条已原样沿用到新开的脚本编写运行 /, 'the two passed in different rounds: the workbook they are delivered in has not run yet');
  assert.deepEqual([both.carried, state.volume, state.cases.map((row) => row.passed_in)], [['00', '02'], { n: 1 }, [undefined, undefined, undefined]]);
  // Each plan is carried from the run it was judged in last.
  assert.deepEqual(t.calls.filter((call) => call.tool === 'case-compile/carry-plans.ts').slice(1).map((call) => [call.args[call.args.indexOf('--source') + 1], readdirSync(call.args[call.args.indexOf('--source-plans') + 1]!)]), [['plan-run', ['00.json']], [join('rework-4', 'plan-run'), ['02.json']]]);
});

test('a writer called again gets its own draft back, not the converted plan the audit wrote over it', async () => {
  const draft = (text: string) => JSON.stringify({ schema: 'plan-ir@1', item: 'doc:01', text });
  const converted = '{"item":"doc:01","converted":true}', plan = join('cases', '01', 'plan', '01.json');
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }], { judge: 'model', more: (tool, args) => {
    if (tool === 'fidelity-brief.ts') writeFileSync(join(args[args.indexOf('--out') + 1]!, '01.brief.json'), '{}');
    return undefined;
  } });
  await rework(state, { ...OPENED, judge: 'model' }, 'returns-1', undefined, gates(t.run));
  await writeFile(plan, draft('round 2'));
  await next(state, '编写 01', gates(t.run));
  assert.equal(state.cases[1]!.stage, 'auditing');
  assert.equal(readFileSync(join('cases', '01', 'source', '01.json'), 'utf8'), draft('round 2'));
  // The audit passed and its result was written over the draft; the device then refuses the plan.
  await writeFile(plan, converted); await writeFile(join('cases', '01', 'ready', '01.json'), converted);
  Object.assign(state.cases[1]!, { stage: 'ready' });
  await returned('returns-2', state.cases.map((row, n) => ({ item: row.autoid, verdict: n === 1 ? 'fail' : 'pass' })));
  await rework(state, { ...OPENED, judge: 'model', plan_run: NEXT_PLAN }, 'returns-2', undefined, gates(t.run));
  assert.equal(readFileSync(plan, 'utf8'), draft('round 2'), 'the writer edits what it wrote');
  assert.ok(readFileSync(join(state.cases[1]!.prior!.at(-1)!.plans, '01.json'), 'utf8').includes('converted'), 'what ran on the device stays the plan of the round');
});

/** A draft as a writer handed it in under 3.39.0: a program, and one long file that goes to two hosts, each as a string of the plan. */
const PEER = '# 对端\n'.repeat(9_600), HOLD = "print('held “1”')\n", WIRE = 'x = 1\n';
const withTexts = (hold = HOLD) => ({ schema: 'plan-ir@1', item: 'doc:01', handling: 'handled', scripts: [{ name: 'hold.py', purpose: '保持连接', program: hold }, { name: 'wire.py', purpose: '帧', program: WIRE }],
  steps: ['host0', 'host1'].map((object) => ({ object, method: 'shell', args: [], keywords: {}, file: { path: '/tmp/900001_peer.py', content: PEER } })) });
const CASE1 = join('cases', '01', 'plan'), inPlan = (name: string) => readFileSync(join(CASE1, name), 'utf8'), shaOf = (data: string) => createHash('sha256').update(data).digest('hex');
/** The second case did not pass, and its writer has the draft again. audit: what the audits of the case say, one after the other. */
async function givenBack(audit: boolean[] = [], check?: RunTool) {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }], { judge: 'model', more: (tool, args) => {
    if (tool === 'fidelity-brief.ts') writeFileSync(join(flagOf(args, '--out')!, '01.x.brief.json'), '{}');
    if (tool !== 'fidelity-apply.ts') return undefined;
    const holds = audit.shift();
    return ok(JSON.stringify({ ready: holds, merged: [], skipped: [], attention: holds ? [] : [{ file: '01.json', state: '未确认', message: '步骤 1 改动了作者的条件' }], rows: [] }));
  } });
  await mkdir(join('cases', '01', 'source')); await writeFile(join('cases', '01', 'source', '01.json'), JSON.stringify(withTexts(), null, 2));
  const g = gates(check ? async (skill, tool, args, stdin) => (tool === 'check-plan.ts' ? check(skill, tool, args, stdin) : t.run(skill, tool, args, stdin)) : t.run);
  await writeFile(join(CASE1, 'old.py'), 'given up in an earlier round');
  await rework(state, { ...OPENED, judge: 'model' }, 'returns-1', undefined, g);
  return { state, c: state.cases[1]!, t, g, open: { ...OPENED, judge: 'model', plan_run: NEXT_PLAN }, task: () => flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts' && flagOf(call.args, '--role') === 'write')!.args, '--note')! };
}

/** The writer says in the plan file what it could not settle, writes the whole of it in a form of its own, and changes nothing else. */
const UNSETTLED = ['合成：没有查到单位'], leaveUnsettled = () => writeFile(join(CASE1, '01.json'), JSON.stringify({ unsettled: UNSETTLED, ...JSON.parse(inPlan('01.json')) }, null, 3));

test('a writer gets its plan back with each program and long text in a file beside it; a change of one file is a new plan, and the plan that is taken has everything in it again', async () => {
  const { state, c, g, task } = await givenBack();
  assert.deepEqual(readdirSync(CASE1).sort(), ['01.json', '900001_peer.py', 'hold.py', 'wire.py'], 'one file for both hosts, and none of the round before');
  assert.deepEqual([inPlan('900001_peer.py') === PEER, inPlan('hold.py'), JSON.parse(inPlan('01.json'))], [true, HOLD, { ...withTexts(), scripts: [{ name: 'hold.py', purpose: '保持连接' }, { name: 'wire.py', purpose: '帧' }], steps: withTexts().steps.map((step) => ({ ...step, file: { path: '/tmp/900001_peer.py', from: '900001_peer.py' } })) }]);
  assert.deepEqual([PEER.length, inPlan('01.json').length < 1_000], [48_000, true]);
  assert.doesNotMatch(task(), /hold\.py/, 'the task reads the plan file and says itself what stands beside it');
  await writeFile(join(CASE1, 'hold.py'), 'print(2)\n');
  await next(state, '编写 01', g);
  assert.equal(c.stage, 'auditing', c.carry ?? c.stopped);
  for (const part of ['plan', 'source']) assert.deepEqual(JSON.parse(readFileSync(join('cases', '01', part, '01.json'), 'utf8')), withTexts('print(2)\n'), part);
  assert.deepEqual(readdirSync(CASE1), ['01.json'], 'a text stands in one place');
});

// Under 3.42 a writer told what it could not settle in its closing answer, and the file stayed as it was. In the file it made another plan of the one that had failed, or that an audit had sent back.
test('a plan of which its writer changed neither the file nor a text beside it is the plan of the last round, also with what its writer could not settle and where 3.39.0 took the digests of it', async () => {
  // A state of 3.39.0 names the bytes of a plan that has everything in it, in whatever form its writer gave them.
  const raw = JSON.stringify(withTexts(), null, 3), older = async (c: CaseState) => { await rm(CASE1, { recursive: true }); await mkdir(CASE1); await writeFile(join(CASE1, '01.json'), raw); Object.assign(c, { draft_sha256: shaOf(raw), ran_sha256: shaOf(raw) }); };
  for (const from of ['3.39.0', '3.39.0, and a stop after it', 'now']) {
    const { state, c, t, g } = await givenBack();
    if (from !== 'now') await older(c);
    if (from.includes('stop')) {
      await resume(state, g);
      const before = structuredClone(state), step = await next(state, '编写 01', g, false, '编写 01 的子代理调用结束');
      assert.deepEqual([step.nothing_left, step.actions, step.running, state], [true, [], ['编写 01'], before], 'a call that brought nothing changes nothing of the case');
    }
    if (from === 'now') await leaveUnsettled();
    await next(state, '编写 01', g);
    assert.deepEqual([c.stage, c.attempts.write, readdirSync(CASE1).length, flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts')!.args, '--held')], ['writing', 2, 4, 'ran'], `${from}: one more writer of the round, with the texts in files`);
    if (from === 'now') assert.deepEqual(JSON.parse(inPlan('01.json')).unsettled, UNSETTLED, 'and with what the one before could not settle');
    await leaveUnsettled(); await next(state, '编写 01', g);
    assert.deepEqual([c.stage, c.stopped], ['stopped', '编写模型没有写出新的自动化用例，自动化用例和上一轮测试执行用的相同，没有再次测试执行'], from);
  }
  const { state, c, g } = await givenBack(), changed = JSON.stringify(withTexts('print(2)\n'), null, 3);
  await older(c); await writeFile(join(CASE1, '01.json'), changed);
  await next(state, '编写 01', g);
  assert.deepEqual([c.stage, inPlan('01.json')], ['auditing', changed], 'a plan written inside stays as it was written');
});

test('a plan that an audit sent back is audited again when its writer changed a program alone, and is not when it changed nothing or only said what it could not settle; the writer of its next round finds the same draft', async () => {
  for (const [hold, stage, left] of [[HOLD, 'stopped', 1], ['print(2)\n', 'ready', 0]] as const) {
    const audits = [false, false, true], { state, c, t, g, task, open } = await givenBack(audits), audit = async () => { await writeFile(join('cases', '01', 'audit', '01.x.verdict.json'), '{}'); await next(state, '审计 01', g); };
    await writeFile(join(CASE1, 'wire.py'), 'x = 2\n'); await next(state, '编写 01', g); await audit();
    assert.deepEqual([c.stage, c.attempts.write, readdirSync(CASE1)], ['auditing', 1, ['01.json']], 'a second auditor judges it before it goes back');
    await audit();
    assert.deepEqual([c.stage, c.audit_rewrite, inPlan('wire.py'), readdirSync(CASE1).length], ['writing', 1, 'x = 2\n', 4], 'given back as it was handed in');
    assert.match(task(), /An independent audit sent the plan of this case back/);
    assert.equal(flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts')!.args, '--held'), 'new', 'what its writer changed has not run');
    await writeFile(join(CASE1, 'hold.py'), hold); await leaveUnsettled(); await next(state, '编写 01', g);
    if ((c.stage as string) === 'auditing') await audit();
    assert.deepEqual([c.stage, audits.length], [stage, left], c.stopped);
    if (stage === 'ready') { assert.deepEqual((JSON.parse(readFileSync(join('cases', '01', 'ready', '01.json'), 'utf8')).scripts as Array<{ program: string }>).map((script) => script.program), [hold, 'x = 2\n']); continue; }
    await reopen(state, open, undefined, g);
    assert.deepEqual([c.stage, c.audit_rounds, c.audit_rewrite, inPlan('wire.py'), readdirSync(CASE1).length], ['writing', 1, undefined, 'x = 2\n', 4]);
    assert.match(task(), /An independent audit sent the plan of this case back/);
    assert.deepEqual([readdirSync(CASE1).sort(), JSON.parse(inPlan('01.json')).unsettled], [['01.json', '900001_peer.py', 'hold.py', 'wire.py'], UNSETTLED], 'the writer finds the draft with its files');
    assert.equal(flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts')!.args, '--round-limit'), '2', 'one run on the device and one round the audit ended are behind it');
  }
});

test('a case the audit sent back is left out of the round, and the people who read along are told that it has another; so are they when that round begins', async () => {
  const { state, t } = await afterDevice(([a, , c]) => [{ item: a, verdict: 'pass' }, { item: c, verdict: 'pass' }]), [, back] = state.cases as [CaseState, CaseState, CaseState];
  await rm('returns-1', { recursive: true });
  const sentBack = () => Object.assign(back, { stage: 'stopped', stopped: '合成', stop_kind: 'audit_refused', audit_refusal: `${'前面的部分都成立。'.repeat(300)}不成立的在最后`, carry: 'synthetic words of the audit' });
  sentBack();
  const opened = await reopen(state, OPENED, undefined, gates(t.run)), then = { ...OPENED, plan_run: NEXT_PLAN };
  assert.match(opened.message, /：2 条就绪的自动化用例已原样沿用；没有通过独立审核的 1 条（01）不放进这一轮，下一轮重新编写。就绪 2 条，1 条留到下一轮重新编写$/);
  const collected = await collect(state, 'plans-1');
  assert.deepEqual([flagOf(openCalls(t.calls).at(-1)!, '--exclude'), opened.excluded, collected.copied, collected.excluded], [back.autoid, undefined, 2, undefined]);
  await returned(join('reopen-1', 'returns-1'), [state.cases[0]!, state.cases[2]!].map((c) => ({ item: c.autoid, verdict: 'pass' })));
  const next = await rework(state, then, join('reopen-1', 'returns-1'), undefined, gates(t.run));
  assert.match(next.message, /^第 2 轮重新编写：新开脚本编写运行 \S+（rework-2[\\/]open-compile\.json），没有通过独立审核的 1 条（01）重新编写，2 条已经通过的这一轮不再执行，留到最后整份验证。等待启动 1 个子代理/);
  assert.deepEqual([next.reworked, back.stage, back.audit_rounds], [['01'], 'writing', 1]);
  const kept = back.review!.at(-1)!;
  const [, before, rest] = /^上一轮的自动化用例没有通过审核，这一轮带着原因重新编写（前面 (\d+) 字略去。(前面的部分都成立。.*不成立的在最后)）$/.exec(kept)!;
  assert.deepEqual([Number(before) + rest!.length, kept.length < 1600], [back.audit_refusal!.length, true], 'a long reason keeps its end in the note, from the beginning of a sentence, and says how much stands before it');
  assert.match(flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts')!.args, '--note')!, /synthetic words of the audit/);
  sentBack();
  const alone = await reopen(state, { ...then, plan_run: state.plan_run }, undefined, gates(t.run));
  assert.match(alone.message, /；没有通过独立审核的 1 条（01）重新编写。等待启动 1 个子代理/, 'nothing else runs in this round: the next one begins at once');
  sentBack();
  const last = await reopen(state, { ...then, plan_run: state.plan_run }, undefined, gates(t.run));
  assert.deepEqual([back.stage, back.excluded, back.stopped, back.audit_rounds], ['excluded', '写好的自动化用例没有通过审核', '合成', MAX_ROUNDS], 'the round that no other follows counts too');
  assert.match(last.message, /1 条不放进/, 'its rounds are used up');
});

test('a plan that names a file its writer did not write goes to one more writer with the path of it, and what was written is kept', async () => {
  const { state, c, g, task } = await givenBack([], async (_skill, _tool, args) => runCheckPlan(args));
  await rm(join(CASE1, 'wire.py')); await writeFile(join(CASE1, 'hold.py'), 'print(2)\n'); await writeFile(join(CASE1, 'wires.py'), WIRE);
  await next(state, '编写 01', g);
  assert.deepEqual([c.stage, c.attempts.write], ['writing', 2]);
  assert.ok(task().includes(`the program of "wire.py" is not in the plan, and there is no file ${join(CASE1, 'wire.py')}`), task());
  assert.deepEqual([readdirSync(CASE1).sort(), inPlan('hold.py')], [['01.json', '900001_peer.py', 'hold.py', 'wires.py'], 'print(2)\n'], 'a file under another name is still there for the next writer');
});

test('a writer that is called again after a stop finds its plan as its task says, also where the stop came while the plan was judged', async () => {
  const { state, g } = await givenBack(), before = structuredClone(state), c = before.cases[1]!;
  await writeFile(join(CASE1, 'hold.py'), 'print(2)\n');
  await next(state, '编写 01', g); // the command ended before its state was written
  assert.deepEqual(readdirSync(CASE1), ['01.json']);
  const again = await resume(before, g);
  assert.deepEqual([again.actions.map((action) => action.label), readdirSync(CASE1).sort(), inPlan('hold.py')], [['编写 01'], ['01.json', '900001_peer.py', 'hold.py', 'wire.py'], 'print(2)\n']);
  // What a writer has written in another form is its work, and no draft of an earlier round is put in its place.
  const own = '{"item":"doc:01","handling":"handled","slots":{"plan":[]}}';
  await writeFile(join(CASE1, '01.json'), own); await resume(before, g);
  assert.equal(inPlan('01.json'), own);
  await next(before, '编写 01', g);
  assert.equal(c.stage, 'auditing');
});

test('a writer that a renewal finds at its work leaves its files to the next one; a plan nobody changed is still what ran', async () => {
  for (const [touched, stage] of [[false, 'writing'], [true, 'auditing']] as const) {
    const { state, c, g, open } = await givenBack();
    if (touched) {
      await writeFile(join(CASE1, 'hold.py'), 'print(2)\n');
      // The disk of a Mac holds this name and the one the pipeline gives the text as one file.
      await rename(join(CASE1, '900001_peer.py'), join(CASE1, '900001_PEER.py')); await writeFile(join(CASE1, '01.json'), inPlan('01.json').replaceAll('"from": "900001_peer.py"', '"from": "900001_PEER.py"'));
    }
    await renew(state, open, {}, g);
    assert.deepEqual([c.stage, c.attempts.write, inPlan('hold.py')], ['writing', 1, touched ? 'print(2)\n' : HOLD]);
    for (const step of JSON.parse(inPlan('01.json')).steps as Array<{ file: { from: string } }>) assert.equal(inPlan(step.file.from), PEER);
    await next(state, '编写 01', g);
    assert.equal(c.stage, stage);
  }
});

test('a run in which the runner sent the device nothing of a case takes none of its device rounds: the plan goes back to its writer with the reason, and after three such runs the case leaves', async () => {
  const said = 'row=34 object=Seg0_tmp method=cmd_config not_sent (unapproved_command): row 34 Seg0_tmp.cmd_config context=segment.config';
  const unsent = (item: string) => ({ item, verdict: 'inconc', log: null, sessions: { 'diag-34.txt': 'job1/diag-34.txt' } });
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, unsent(b!), { item: c, verdict: 'pass' }]);
  await mkdir(join('returns-1', 'job1')); await writeFile(join('returns-1', 'job1', 'diag-34.txt'), `${said}\n${said}\n`);
  const once = await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
  assert.deepEqual([once.reworked, state.cases.map((row) => [row.device_rounds ?? 0, row.unsent_rounds ?? 0])], [['01'], [[0, 0], [0, 1], [0, 0]]]);
  const note = t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts').at(-1)!.args;
  assert.ok(note[note.indexOf('--note') + 1]!.includes(`The runner sent the device nothing of the last plan, which is not counted as a device round. Its reason: ${said}`), note[note.indexOf('--note') + 1]);
  // A writer that says it is blocked has made no use of that reason, which stands nowhere else in its task: the next one is given it as well.
  await next(state, '编写 01', gates(t.run), false, undefined, true);
  assert.ok(flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts')!.args, '--note')!.includes(`it was blocked, and left the plan as it was. The runner sent the device nothing of the last plan, which is not counted as a device round. Its reason: ${said}`));
  Object.assign(state.cases[1]!, { stage: 'ready', unsent_rounds: 2 });
  await returned('returns-2', [unsent(state.cases[1]!.autoid)]);
  const last = await rework(state, { ...OPENED, plan_run: NEXT_PLAN }, 'returns-2', undefined, gates(t.run));
  assert.deepEqual([last.gave_up.map((g) => g.reason), state.cases[1]!.excluded], [['执行器 3 次都没有把这条用例发到设备'], '执行器 3 次都没有把这条用例发到设备']);
});

test('a rework whose writer left the plan of the last round as it was sends nothing to the device; where the analysis laid the failure on the device or on something that passes, the same plan is the confirmation', async () => {
  for (const [attribution, stage] of [['producer_error', 'stopped'], [undefined, 'stopped'], ['target_side', 'auditing'], ['transient', 'auditing']] as const) {
    const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }], { judge: 'model', more: (tool, args) => {
      if (tool === 'fidelity-brief.ts') writeFileSync(join(args[args.indexOf('--out') + 1]!, '01.brief.json'), '{}');
      return undefined;
    } });
    await writeFile(join('notes', '01.json'), JSON.stringify({ round: 1, cases: { [state.cases[1]!.autoid]: { judged: '未通过', remedy: '改写', ...(attribution ? { attribution } : {}) } } }));
    await rework(state, { ...OPENED, judge: 'model' }, 'returns-1', 'notes', gates(t.run));
    const note = () => flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts')!.args, '--note')!;
    assert.equal(note().includes('may be handed in as it is'), stage === 'auditing', 'the writer is told what is done with the same plan');
    // A writer that says it is blocked hands in no plan, whatever the last run came to. The next one is told that and what that writer had been told.
    if (stage === 'auditing') {
      const told = note();
      await leaveUnsettled(); await next(state, '编写 01', gates(t.run), false, undefined, true);
      assert.deepEqual([state.cases[1]!.stage, state.cases[1]!.attempts.write], ['writing', 2]);
      assert.ok(note().startsWith(`The writer before you handed back that it was blocked, and left the plan as it was. ${told}`), note());
    }
    await next(state, '编写 01', gates(t.run));
    if (stage === 'stopped') {
      assert.deepEqual([state.cases[1]!.stage, state.cases[1]!.attempts.write], ['writing', 2], 'the case gets one more writer in the round');
      assert.match(note(), /The writer before you handed in the plan of the last round as it was\. It does not run again unchanged\. Its last run on the devices did not pass/);
      await next(state, '编写 01', gates(t.run));
    }
    assert.equal(state.cases[1]!.stage, stage, String(attribution));
    if (stage === 'stopped') assert.equal(state.cases[1]!.stopped, '编写模型没有写出新的自动化用例，自动化用例和上一轮测试执行用的相同，没有再次测试执行');
  }
});

test('a writer whose call ended without a hand-back is judged by the file it left: a new plan goes through the checks and says so in the review, the file as it was found says nothing of the case, which stands as it was', async () => {
  const fact = '编写 01 的子代理调用结束：用满 100 次请求';
  const start = async () => {
    const made = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }], { judge: 'model', more: (tool, args) => {
      if (tool === 'fidelity-brief.ts') writeFileSync(join(args[args.indexOf('--out') + 1]!, '01.brief.json'), '{}');
      return tool === 'check-plan.ts' && readFileSync(join('cases', '01', 'plan', '01.json'), 'utf8').includes('half') ? bad('参数无效：计划缺少步骤。') : undefined;
    } });
    await rework(made.state, { ...OPENED, judge: 'model' }, 'returns-1', undefined, gates(made.t.run));
    return made;
  };
  const left = await start(), before = structuredClone(left.state), calls = left.t.calls.length, step = await next(left.state, '编写 01', gates(left.t.run), false, fact);
  assert.deepEqual([step.nothing_left, step.actions, left.state, left.t.calls.length], [true, [], before, calls], 'no other writer is sent for, and nothing is judged');
  const wrote = await start();
  await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"01 round 2"}');
  await next(wrote.state, '编写 01', gates(wrote.t.run), false, fact);
  assert.equal(wrote.state.cases[1]!.stage, 'auditing', 'the plan is audited like any other');
  assert.ok(wrote.state.cases[1]!.review!.some((line) => line.includes('是编写子代理中断以前写好的')));
  const half = await start();
  await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"half"}');
  await next(half.state, '编写 01', gates(half.t.run), false, fact);
  assert.match(flagOf(half.t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts')!.args, '--note')!, /The checks sent back the plan that is in the plan file: .*Local plan check failed: 参数无效：计划缺少步骤/);
  await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"half, again"}');
  await next(half.state, '编写 01', gates(half.t.run), false, fact);
  assert.deepEqual([half.state.cases[1]!.stage, half.state.cases[1]!.stopped], ['stopped', `${fact}\n参数无效：计划缺少步骤。`]);
  await assert.rejects(next(half.state, '审计 00', gates(half.t.run), false, fact), /标签 审计 00 对不上/);
});

test('a finding against the device ends no case: one that its analyses lay on the device in two rounds goes to a writer each time, as long as it has rounds', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]), b = state.cases[1]!;
  const blamed = async (dir: string, round: number): Promise<void> => { await mkdir(join(dir, 'notes'), { recursive: true }); await writeFile(join(dir, 'notes', '01.json'), JSON.stringify({ round, cases: { [b.autoid]: { round, judged: '合成', remedy: '合成', attribution: 'target_side' } } })); };
  await blamed('.', 1);
  assert.deepEqual([(await rework(state, OPENED, 'returns-1', 'notes', gates(t.run))).reworked, b.stage], [['01'], 'writing']);
  b.stage = 'ready';
  await mkdir(join('rework-2', 'returns-1'), { recursive: true }); await writeFile(join('rework-2', 'returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: [{ item: b.autoid, verdict: 'fail' }] }] }));
  await blamed('rework-2', 2);
  const again = await rework(state, { ...OPENED, plan_run: state.plan_run }, join('rework-2', 'returns-1'), join('rework-2', 'notes'), gates(t.run));
  assert.deepEqual([again.reworked, b.stage, b.device_rounds, b.prior?.map((one) => one.attribution)], [['01'], 'writing', 2, ['target_side', 'target_side']]);
});

test('a run whose failed checks were all given the replies of other host commands takes no device round, and the same plan may run again; one check that read its own reply makes it a round', async () => {
  const at = '2026-12-16 12:00:00 ', first = 'ls /tmp/first', own = 'cat /tmp/second';
  const log = (last: string) => [`${at}host1 executes command: ${first}`, `${at}host1 executes command: ${own}`, `${at}#### Fail Num 1: fail to find A in : `, `${at}${first}`, `${at}host1 executes command: ${own} -n`, `${at}#### Fail Num 2: fail to find B in : `, `${at}${last}`].join('\n');
  for (const [last, rounds, misread, stage] of [[own, 0, 1, 'auditing'], [`${own} -n`, 1, 0, 'writing']] as const) {
    const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail', log: 'b.txt' }, { item: c, verdict: 'pass' }], { judge: 'model', more: (tool, args) => {
      if (tool === 'fidelity-brief.ts') writeFileSync(join(args[args.indexOf('--out') + 1]!, '01.brief.json'), '{}');
      return undefined;
    } });
    await writeFile(join('returns-1', 'b.txt'), log(last));
    await rework(state, { ...OPENED, judge: 'model' }, 'returns-1', undefined, gates(t.run));
    assert.deepEqual([state.cases[1]!.device_rounds ?? 0, state.cases[1]!.misread_rounds ?? 0], [rounds, misread]);
    const brief = t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts').at(-1)!.args, note = brief[brief.indexOf('--note') + 1]!;
    assert.equal(note.includes(`did not get the reply of its own host command (what it was given belongs to ${first}; ${own})`), misread === 1, note);
    await next(state, '编写 01', gates(t.run));
    assert.deepEqual([state.cases[1]!.stage, state.cases[1]!.attempts.write], [stage, stage === 'writing' ? 2 : 1]);
  }
});

test('a pass taken back because its check read another command is run again without costing a device round', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'inconc', runner_verdict: 'pass', misread: ['ls /tmp/first'], execution_contexts: { checked: true, observed: 'pass' } }, { item: c, verdict: 'pass' }]);
  const out = await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
  assert.deepEqual([out.reworked, state.cases[1]!.device_rounds ?? 0, state.cases[1]!.misread_rounds, state.volume], [['01'], 0, 1, undefined]);
});

test('one plan that came to no verdict in three runs, one after the other, leaves the rework; a verdict or a new plan starts the count again', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'none' }, { item: c, verdict: 'fail' }]);
  const ids = state.cases.map((row) => row.autoid), settle = () => Object.assign(state.cases[2]!, { stage: 'ready' });
  await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
  assert.deepEqual(state.cases.map((row) => row.unsettled_rounds ?? 0), [0, 1, 0]);
  settle(); await writeFile(join('cases', '02', 'plan', '02.json'), '{"plan":"02 round 2"}');
  state.cases[1]!.unsettled_rounds = 2;
  await returned('returns-2', [{ item: ids[0], verdict: 'pass' }, { item: ids[1], verdict: 'none' }, { item: ids[2], verdict: 'fail' }]);
  const out = await rework(state, { ...OPENED, plan_run: NEXT_PLAN }, 'returns-2', undefined, gates(t.run));
  assert.deepEqual([out.reworked, out.gave_up.map((row) => row.label.slice(0, 2)), state.cases[1]!.stage], [['02'], ['01'], 'excluded']);
  assert.match(state.cases[1]!.excluded!, /^同一份自动化用例 3 次测试执行都没有得出结论/);
  const other = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'pass' }, { item: c, verdict: 'fail' }]);
  other.state.cases[1]!.unsettled_rounds = 2;
  await rework(other.state, OPENED, 'returns-1', undefined, gates(other.t.run));
  assert.equal(other.state.cases[1]!.unsettled_rounds, undefined);
});

test('a case without a round left that fails in a delivery volume runs once more with its workbook and leaves at its second failure, until MAX_VOLUMES; the last one that fails ends the device runs', async () => {
  const { state, t } = await afterDevice(([a, b, c, d]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }, { item: d, verdict: 'pass' }], { count: 4 });
  for (const n of [1, 2]) state.cases[n]!.device_rounds = 2;
  const [a, b, c, d] = state.cases.map((row) => row.autoid);
  await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
  await returned('returns-2', [{ item: a, verdict: 'pass' }, { item: c, verdict: 'fail' }, { item: d, verdict: 'pass' }]);
  const second = await rework(state, { ...OPENED, plan_run: NEXT_PLAN }, 'returns-2', undefined, gates(t.run));
  assert.match(second.message, /^第 2 次交付用的测试执行：1 条第一次没有通过，连同它那一份再执行一次（02），3 条已原样沿用到新开的脚本编写运行 run_01planplanplanplanplan02（deliver-2[\\/]open-compile\.json）/);
  assert.deepEqual([state.volume, state.plan_run, state.cases.map((row) => row.device_rounds ?? 0)], [{ n: 2 }, 'run_01planplanplanplanplan02', [0, 3, 2, 0]], 'a first failure with the workbook takes no round');
  await returned('returns-3', [{ item: a, verdict: 'pass' }, { item: c, verdict: 'fail' }, { item: d, verdict: 'fail' }]);
  const third = await rework(state, { ...OPENED, plan_run: 'run_01planplanplanplanplan02' }, 'returns-3', undefined, gates(t.run));
  assert.match(third.message, /^第 3 次交付用的测试执行：1 条不放进自动化用例 Excel（02），1 条第一次没有通过，连同它那一份再执行一次（03），2 条已原样沿用到新开的脚本编写运行 run_01planplanplanplanplan03（deliver-3[\\/]open-compile\.json）/);
  assert.deepEqual(state.cases.map((row) => [row.stage, row.excluded]), [['ready', undefined], ['excluded', '模型未找到解决方案：测试执行 3 轮仍未通过（最后一轮判定：未通过）'], ['excluded', '交付用的测试执行里两次没有通过，最后一次是第 2 次（判定：未通过）'], ['ready', undefined]]);
  const opened = t.calls.filter((call) => call.tool === 'case-compile/open-compile.ts').at(-1)!.args;
  assert.equal(opened[opened.indexOf('--exclude') + 1], [b, c].join(','), 'both cases outside the volume are excluded from the new run');
  assert.deepEqual(readdirSync(join('deliver-3', 'source-plans')).sort(), ['00.json', '03.json']);
  // the last volume there is
  state.volume = { n: MAX_VOLUMES };
  await returned('returns-4', [{ item: a, verdict: 'fail' }, { item: d, verdict: 'pass' }]);
  const calls = t.calls.length;
  const over = await rework(state, { ...OPENED, plan_run: 'run_01planplanplanplanplan03' }, 'returns-4', undefined, gates(t.run));
  assert.match(over.message, new RegExp(`^第 ${MAX_VOLUMES} 次交付用的测试执行仍有 1 条没有通过（00），测试执行到此为止：没有整份检查正确的交付用自动化用例 Excel$`));
  assert.deepEqual([state.volume?.result, t.calls.length, existsSync('deliver-4')], ['failed', calls, false]);
  await assert.rejects(rework(state, { ...OPENED, plan_run: 'run_01planplanplanplanplan03' }, 'returns-4', undefined, gates(t.run)), new RegExp(`交付用的自动化用例 Excel ${MAX_VOLUMES} 次测试执行都没有整份正确，测试执行到此为止`));
  // a state saved under the earlier cap of two, read by this one, says how many ran and not what the cap is now
  const saved = structuredClone(state); saved.volume = { n: 2, result: 'failed' };
  await assert.rejects(rework(saved, { ...OPENED, plan_run: 'run_01planplanplanplanplan03' }, 'returns-4', undefined, gates(t.run)), /交付用的自动化用例 Excel 2 次测试执行都没有整份正确/);
});

test('a case that fails twice with its workbook is written again while it has a round left, with the plan, the returns and the analysis of that run', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'fail' }]);
  state.volume = { n: 2 }; Object.assign(state.cases[1]!, { volume_fails: 1, device_rounds: 1 });
  await writeFile(join('notes', '01.json'), JSON.stringify({ cases: { [state.cases[1]!.autoid]: { judged: 'x', remedy: 'y', attribution: 'producer_error' } } }));
  const step = await rework(state, OPENED, 'returns-1', 'notes', gates(t.run)), opened = openCalls(t.calls).at(-1)!;
  assert.match(step.message, /^第 3 次交付用的测试执行：1 条第一次没有通过，连同它那一份再执行一次（02），1 条以前通过过、整份执行两次没有通过，重新编写（01），2 条已原样沿用/);
  assert.deepEqual([step.carried, step.reworked, step.gave_up, opened.includes('--exclude')], [['00', '02'], ['01'], [], false], 'its workbook runs whole, with the new plan in it');
  const c = state.cases[1]!, task = t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write'))!.args;
  assert.deepEqual([c.stage, c.device_rounds, c.volume_fails, c.prior], ['writing', 2, 1, [{ plans: join('deliver-3', 'prior-plans'), returns: 'returns-1', notes: 'notes', attribution: 'producer_error' }]], 'the new plan has one run with the workbook');
  assert.equal(JSON.parse(readFileSync(join('deliver-3', 'prior-plans', '01.json'), 'utf8')).plan_run, OPENED.plan_run, 'stamped with the run it was judged in');
  assert.match(flagOf(task, '--note')!, /failed twice in the whole workbook/);
});

test('late delivery runs close down: no case is written again after the fourth, and from the seventh on one failure is enough to leave', async () => {
  const at = async (n: number, fails: number) => {
    const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
    state.volume = { n }; Object.assign(state.cases[1]!, { volume_fails: fails, device_rounds: 0 });
    await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
    return [state.cases[1]!.stage, state.cases[1]!.excluded, state.cases[0]!.stage];
  };
  assert.deepEqual((await at(VOLUMES_WRITTEN_AGAIN, 1))[0], 'writing');
  assert.deepEqual(await at(VOLUMES_WRITTEN_AGAIN + 1, 1), ['excluded', '交付用的测试执行里两次没有通过，最后一次是第 5 次（判定：未通过）', 'ready']);
  assert.deepEqual((await at(VOLUMES_CLOSING - 1, 0))[0], 'ready', 'a first failure is tried once more');
  assert.deepEqual(await at(VOLUMES_CLOSING, 0), ['excluded', '第 7 次交付用的测试执行没有通过；从第 7 次起不再重试，好让同一份 Excel 的其余用例整份通过（判定：未通过）', 'ready']);
});

/** The compile has several batches, and there was no run of all their cases. */
const NO_WHOLE: NonNullable<PipelineState['whole']> = { n: 0, from: 0, result: 'none', apart: {}, missed: [], written: [] };
test('a workbook that passed as a whole is not run again: a round runs the cases that have not passed, a delivery run the workbooks that have not passed as a whole', async () => {
  const { state, t } = await afterDevice(([a, b]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }], { count: 4 });
  const [a, b, c, d] = state.cases.map((row) => row.autoid) as [string, string, string, string];
  state.cases.forEach((row, n) => { row.batch = n < 2 ? 1 : 2; });
  await returned('returns-1-b2', [{ item: c, verdict: 'pass' }, { item: d, verdict: 'pass' }]);
  state.whole = NO_WHOLE;
  const go = async (dir: string) => rework(state, JSON.parse(readFileSync(state.open!, 'utf8')), dir, undefined, gates(t.run));
  const left = () => flagOf(openCalls(t.calls).at(-1)!, '--exclude'), kept = () => state.cases.map((row) => [row.passed_in, row.whole]);

  const round = await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
  assert.deepEqual([round.reworked, round.carried, left()], [['01'], [], [a, c, d].join(',')]);
  assert.deepEqual(kept(), [['returns-1', undefined], [undefined, undefined], ['returns-1-b2', undefined], ['returns-1-b2', undefined]]);
  Object.assign(state.cases[1]!, { stage: 'ready' });

  await returned(join('rework-2', 'returns-1'), [{ item: b, verdict: 'pass' }]);
  const volume = await go(join('rework-2', 'returns-1'));
  assert.match(volume.message, /^第 1 次交付用的测试执行：2 条所在的 Excel 已经整份通过，不再执行，2 条已原样沿用到新开的脚本编写运行 /);
  assert.deepEqual([volume.carried, left(), state.volume], [['00', '01'], [c, d].join(','), { n: 1 }], 'the second batch passed as a whole in the first round; the cases of the first passed in two');
  assert.deepEqual(kept(), [[undefined, undefined], [undefined, undefined], ['returns-1-b2', true], ['returns-1-b2', true]]);

  await returned(join('deliver-1', 'returns-1'), [{ item: a, verdict: 'fail' }, { item: b, verdict: 'pass' }]);
  const again = await go(join('deliver-1', 'returns-1'));
  assert.deepEqual([again.carried, left(), state.cases[0]!.volume_fails], [['00', '01'], [c, d].join(','), 1], 'the plan had passed: it runs once more with its workbook, and nothing else does');

  await returned(join('deliver-2', 'returns-1'), [{ item: a, verdict: 'pass' }, { item: b, verdict: 'pass' }]);
  const over = await go(join('deliver-2', 'returns-1'));
  assert.match(over.message, /^交付用的自动化用例 Excel 整份测试执行正确：2 条在同一次测试执行里逐条正确，2 条沿用此前整份通过的那次$/);
  assert.deepEqual([state.volume, openCalls(t.calls).length, state.cases.map((row) => row.device_rounds ?? 0)], [{ n: 2, result: 'passed' }, 3, [0, 1, 0, 0]], 'a round is counted where a case did not pass in it');
});

test('a round opened anew while some of its batches are back keeps what passed there: in a round each case, in a delivery run each workbook that passed as a whole', async () => {
  const half = async (rows: Array<'pass' | 'fail' | 'none'>, volume?: { n: number }, before?: number) => {
    const { state, t } = await afterDevice(([a, b]) => [{ item: a, verdict: rows[0] }, { item: b, verdict: rows[1] }], { count: 4 });
    state.cases.forEach((row, n) => { row.batch = n < 2 ? 1 : 2; }); if (volume) state.volume = volume; if (before) state.cases[1]!.unsettled_rounds = before;
    await writeFile('refused.json', JSON.stringify({ schema: 'merge-refused@1', plan_run: OPEN.plan_run, merge_run: 'run_01mergemergemergemerge0', cases: [{ item: 'doc:03', requirement: 'commands_known', words: '合成：命令不在命令树里', english: 'commands_known: unknown_command at /steps/3' }] }));
    const step = await reopen(state, OPENED, 'refused.json', gates(t.run));
    return { state, t, message: step.message, left: (flagOf(openCalls(t.calls).at(-1)!, '--exclude') ?? '').split(',').filter(Boolean).map((autoid) => state.cases.findIndex((c) => c.autoid === autoid)), kept: state.cases.map((c) => [c.stage, c.passed_in, c.whole, c.failed_in]) };
  };
  const round = await half(['pass', 'fail']);
  assert.deepEqual([round.left, round.kept], [[3, 0, 1], [['ready', 'returns-1', undefined, undefined], ['ready', undefined, undefined, 'returns-1'], ['ready', undefined, undefined, undefined], ['excluded', undefined, undefined, undefined]]]);
  assert.match(round.message, /这一轮已经测试执行正确的 1 条不再执行；这一轮已经执行过、没有通过的 1 条不再执行，这一轮结束后重新编写/);
  // The rest of the round comes back: the one that had failed before is among its failures, with the run it failed in, and goes to its writer with that plan and those returns.
  const [a, b, c] = round.state.cases as [CaseState, CaseState, CaseState], back = join(dirname(round.state.plan_dir), 'returns-1');
  await returned(back, [{ item: c.autoid, verdict: 'pass' }]); await writeFile('pipeline.json', JSON.stringify(round.state));
  // The run it failed in counts its cases in a way of its own: under the number the case has now that run has another one.
  renameSync(join('plan-run', 'items', '01.json'), join('plan-run', 'items', '04.json')); renameSync(join('plan-run', 'items', '00.json'), join('plan-run', 'items', '01.json'));
  const at = (await position({ state: 'pipeline.json', open: 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run' })).state!;
  assert.deepEqual([at.returns.done, at.returns.all_passed, at.returns.rows.map((row) => [row.autoid, row.failed, row.returns, row.plan_dir, row.item_file])], [back, false, [[b.autoid, true, 'returns-1', 'plan-run', join('plan-run', 'items', '04.json')]]]);
  const next = await rework(round.state, JSON.parse(readFileSync(round.state.open!, 'utf8')) as Record<string, unknown>, back, undefined, gates(round.t.run));
  assert.deepEqual([next.reworked, a.passed_in, b.failed_in, b.device_rounds, b.prior!.map((one) => one.returns), c.passed_in], [['01', '03'], 'returns-1', undefined, 1, ['returns-1'], back], 'with it goes the one that the Hub refused');
  assert.equal(JSON.parse(readFileSync(join(b.prior![0]!.plans, '01.json'), 'utf8')).plan_run, OPEN.plan_run, 'the plan is stamped with the run it was judged in');
  // What came to no conclusion runs again with the rest, and that run was one of the three a plan has. After the third the case leaves, and the others go on without it.
  const silent = await half(['pass', 'none']), third = await half(['pass', 'none'], undefined, 2);
  assert.deepEqual([silent.left, silent.state.cases[1]!.unsettled_rounds, silent.state.cases[1]!.device_rounds, silent.kept[1]], [[3, 0], 1, undefined, ['ready', undefined, undefined, undefined]]);
  assert.deepEqual([third.left, third.state.cases[1]!.device_rounds, third.kept[1]!.slice(0, 2)], [[1, 3, 0], undefined, ['excluded', undefined]]);
  assert.equal(third.state.cases[1]!.excluded, '同一份自动化用例 3 次测试执行都没有得出结论，执行器没有交齐判定要的结果；执行器更新后再编译这一条');
  assert.match(third.message, /；1 条 3 次测试执行都没有得出结论，不再执行（01）/);
  // In a delivery run each workbook runs again as a whole, and its own rule says how often (volume_fails).
  assert.equal((await half(['pass', 'none'], { n: 1 }, 2)).state.cases[1]!.stage, 'ready');
  const whole = await half(['pass', 'pass'], { n: 1 });
  assert.deepEqual([whole.left, whole.kept], [[0, 1], [['ready', 'returns-1', true, undefined], ['ready', 'returns-1', true, undefined], ['ready', undefined, undefined, undefined], ['writing', undefined, undefined, undefined]]], 'the workbook waits for the plan that takes the place of the refused one');
  const part = await half(['pass', 'fail'], { n: 1 });
  assert.deepEqual([part.left, part.kept.slice(0, 3)], [[], Array.from({ length: 3 }, () => ['ready', undefined, undefined, undefined])], 'a workbook one case of which did not pass runs again with all its cases');
});

// Until 2026-12-24 a writer was sent the Chinese words of the Hub, also where they were of the workbook, which this pack makes from its plan and it cannot change.
test('a case the Hub refuses at the merge goes to a writer with the English of what a check of its plan found; one of which the workbook alone is refused stops with the words of the Hub, and a newer pack takes its plan along', async () => {
  const { state, t } = await afterDevice(() => []), [a, b, c] = state.cases as [CaseState, CaseState, CaseState], BOOK = '合成：工作簿第 3 行和计划不一致';
  state.open = 'open-compile.json'; await writeFile('open-compile.json', JSON.stringify(OPENED));
  const refused = (n: number, requirement: string, words: string, english: string) => ({ item: `doc:0${n}`, requirement, words, english });
  await writeFile('refused.json', JSON.stringify({ schema: 'merge-refused@1', plan_run: OPEN.plan_run, merge_run: 'run_01mergemergemergemerge0', cases: [
    refused(0, 'commands_known', '合成：命令不在命令树里', 'commands_known: unknown_command at /steps/3'), ...[0, 1].map((n) => refused(n, 'workbook_verified', BOOK, 'workbook_verified: workbook_invalid'))] }));
  await reopen(state, OPENED, 'refused.json', gates(t.run));
  assert.deepEqual([a.stage, a.next_round, a.stop_kind, a.stopped, a.carry], ['excluded', true, 'hub_refused', '合成：命令不在命令树里', 'The checks sent back the plan that is in the plan file: change what they name and keep the rest. At the merge the Hub judged the plan wrong: commands_known: unknown_command at /steps/3']);
  assert.deepEqual([b.stage, b.excluded, b.stop_kind, b.stopped, b.next_round, b.carry, b.unwritten_rounds, c.stage], ['excluded', STOPS.workbook_refused, 'workbook_refused', BOOK, undefined, undefined, undefined, 'ready']);
  // Its plan was never found wrong.
  await renew(state, { ...writtenOpen(state), plan_run: state.plan_run }, {}, gates(t.run));
  assert.deepEqual([b.stage, b.stopped, t.calls.some((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes(b.autoid))], ['ready', undefined, false]);
});

test('before a batch goes out only the hosts are read on which plans that have run named files, and what still runs there from them is told with its case', async () => {
  const { state } = await afterDevice(([a, b]) => [{ item: a, verdict: 'fail' }, { item: b, verdict: 'pass' }]), [a, b] = state.cases as [CaseState, CaseState];
  await mkdir(join(state.plan_dir, 'sources'), { recursive: true });
  await writeFile(join(state.plan_dir, 'sources', 'profile.json'), JSON.stringify({ allowed: [{ object: 'HostA', method: 'run', parameters: { line: 'host_shell' } }], seats: [{ object: 'HostA', device: 'client-a' }, { object: 'HostB', device: 'client-b' }, { object: 'Dut', device: 'dut-0' }] }));
  const sent = (c: CaseState, object: string, line: string) => ({ item: c.plan.item, slots: { plan: [{ data: { blocks: [], steps: [{ object, method: 'run', args: [line] }] } }] } }), asked: string[] = [];
  await mkdir('plans-1', { recursive: true });
  await writeFile(join('plans-1', '00.json'), JSON.stringify(sent(a, 'HostA', 'bash /tmp/loop_a.sh &'))); await writeFile(join('plans-1', '01.json'), JSON.stringify(sent(b, 'Dut', 'show file /tmp/other_b.txt')));
  const read = async (host: string) => { asked.push(host); return { text: '  71 1-00:00:03 bash /tmp/loop_a.sh\n  72 00:01 vi /tmp/somebody.txt' }; };
  const found = await hostsLeft(state, read);
  assert.deepEqual([asked, found.left.map((one) => [one.host, one.pid, one.cases]), found.unread], [['client-a'], [['client-a', '71', [a.autoid]]], []]);
  assert.deepEqual((await hostsLeft(state, async () => { throw new Error('合成：网关太旧'); })).unread, ['client-a：合成：网关太旧']);
  // Nothing of this compile has run yet.
  await rm('returns-1', { recursive: true });
  assert.deepEqual([await hostsLeft(state, read), asked.length], [{ left: [], unread: [] }, 1]);
});

test('a round in which nothing is left to run after a refusal ends with what is back, and no run is opened for what had failed', async () => {
  const { state, t } = await afterDevice(([a, b]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }]), [, b, c] = state.cases as [CaseState, CaseState, CaseState];
  Object.assign(c, { stage: 'stopped', stopped: '合成：合并被拒', stop_kind: 'hub_refused' });
  const step = await reopen(state, OPENED, undefined, gates(t.run));
  assert.match(step.message, /^停下的 1 条（02）不放进这一轮；这一轮其余的都已经执行过，没有通过的接着分析、重新编写$/);
  assert.deepEqual([openCalls(t.calls).length, c.stage, c.next_round, b.failed_in], [0, 'excluded', true, undefined]);
  const next = await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
  assert.deepEqual([next.reworked, c.unwritten_rounds], [['01', '02'], 1]);
});

test('a pack installed while a compile is at work opens no run of its own: the workbooks of two versions cannot be delivered together, and only a start takes the compile along', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]), file = join(state.plan_dir, 'run.json');
  const sealed = JSON.parse(readFileSync(file, 'utf8')), under = (pack: string) => writeFile(file, JSON.stringify({ ...sealed, pack }));
  await under('case-compile@0.0.1');
  await assert.rejects(rework(state, OPENED, 'returns-1', undefined, gates(t.run)), (error: Error & { category?: string }) => error.category === 'temporarily_unavailable' && /这份编译是用 case-compile 0\.0\.1 开的，现在装的是 case-compile \d/.test(error.message));
  // One case of the round has not run yet.
  const index = readFileSync(join('returns-1', 'index.json'), 'utf8'), whole = JSON.parse(index);
  await writeFile(join('returns-1', 'index.json'), JSON.stringify({ ...whole, jobs: whole.jobs.map((job: { rows: unknown[] }) => ({ ...job, rows: job.rows.slice(0, 2) })) }));
  await assert.rejects(reopen(state, OPENED, undefined, gates(t.run)), /没有创建新的运行/);
  await writeFile(join('returns-1', 'index.json'), index);
  assert.deepEqual([openCalls(t.calls).length, existsSync('rework-2'), existsSync('reopen-1')], [0, false, false]);
  await renew(state, OPENED, {}, gates(t.run));
  assert.equal(openCalls(t.calls).length, 1, 'a renewal is what goes on with it');
});

test('a state that 3.38 wrote goes on: its rounds and its delivery volumes ran every case, and a round was counted for a pass too', async () => {
  const round = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  for (const row of round.state.cases) row.device_rounds = 1;
  const step = await rework(round.state, OPENED, 'returns-1', undefined, gates(round.t.run));
  assert.deepEqual([step.round, step.reworked, step.carried, round.state.cases.map((row) => [row.device_rounds, row.passed_in])], [3, ['01'], [], [[1, 'returns-1'], [2, undefined], [1, 'returns-1']]]);
  const volume = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  for (const row of volume.state.cases) row.device_rounds = 2;
  volume.state.volume = { n: 2 };
  const next = await rework(volume.state, OPENED, 'returns-1', undefined, gates(volume.t.run));
  assert.deepEqual([next.carried, volume.state.volume, volume.state.cases.map((row) => row.volume_fails)], [['00', '01', '02'], { n: 3 }, [undefined, 1, undefined]]);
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
  await assert.rejects(rework(refused.state, OPENED, 'returns-1', undefined, gates(run)), /沿用没有做成：参数无效：--source 与 --target 绑定的输入不一致/);
  assert.equal(existsSync('deliver-1'), false, 'the half-opened volume is removed');
  refused.uncarried.push('02');
  const again = await rework(before, OPENED, 'returns-1', undefined, gates(run));
  assert.deepEqual([again.carried, before.volume?.n, before.cases.map((row) => row.stage)], [['00'], 1, ['ready', 'excluded', 'ready']]);
  assert.match(again.message, /1 条已原样沿用到新开的脚本编写运行 .*，1 条重新检查和审核/);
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
  const [a, , c] = state.cases.map((row) => row.autoid), out = [LEFT_OUT, a, c].join(',');
  assert.equal(flagOf(opened!, '--exclude'), out, 'the case left out at the start, and the two that passed: this round runs the third');
  const text = readFileSync(join('rework-2', 'compile-scope.json'), 'utf8');
  assert.deepEqual(JSON.parse(text), SCOPE);
  assert.ok(text.includes(JSON.stringify(SCOPE.words)), 'the words are written as the user gave them');
  const recorded = JSON.parse(readFileSync(state.open!, 'utf8'));
  assert.equal(recorded.items, 1);
  assert.deepEqual([recorded.scope, recorded.exclude], [SCOPE, [LEFT_OUT, a, c]], 'the next open wrote both down again');

  // The round after it starts from that record, and keeps both.
  await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"01 round 2"}');
  await next(state, '编写 01', gates(t.run));
  await returned('returns-2', [{ item: state.cases[1]!.autoid, verdict: 'fail' }]);
  await rework(state, recorded, 'returns-2', undefined, gates(t.run));
  const again = openCalls(t.calls)[1]!;
  assert.equal(flagOf(again, '--scope'), join('rework-3', 'compile-scope.json'));
  assert.deepEqual(JSON.parse(readFileSync(join('rework-3', 'compile-scope.json'), 'utf8')), SCOPE);
  assert.equal(flagOf(again, '--exclude'), out);
  assert.deepEqual([JSON.parse(readFileSync(state.open!, 'utf8')).scope], [SCOPE]);
});

test('a reopen and a delivery volume keep the scope too, and merge the left-out cases of the record with the ones this pipeline dropped, each once and in the order met', async () => {
  // reopen: the case that stopped again is dropped; the record's own left-out case stays first
  const { state, t } = await afterDevice(() => [], { originalAutoids: SCOPE.cases });
  state.open = 'open-compile.json';
  const [a, b, c] = state.cases.map((row) => row.autoid);
  const s = state.cases[1]!;
  s.stage = 'stopped'; s.attempts = { recompose: 1, write: 5 }; s.stopped = '脚本编写 5 次仍未通过：合成原因';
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
  assert.deepEqual([flagOf(later, '--scope'), flagOf(later, '--exclude')], [join('rework-2', 'compile-scope.json'), `${LEFT_OUT},${b},${a}`]);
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
  const passed = [0, 2].map((n) => state.cases[n]!.autoid);
  assert.deepEqual([opened!.includes('--scope'), flagOf(opened!, '--exclude'), existsSync(join('rework-2', 'compile-scope.json'))], [false, passed.join(','), false], 'only the cases that passed are kept out of the round');
  assert.deepEqual(namedFlags(opened!), [undefined, OTHER_BED_DOCS.contract, OTHER_BED_DOCS.inventory, OTHER_BED_DOCS.profile], 'the open record supplies its three revisions');
  const recorded = JSON.parse(readFileSync(state.open!, 'utf8'));
  assert.deepEqual(['scope', 'exclude', ...NAMES].filter((field) => field in recorded), ['exclude','contract','inventory','profile']);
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
  stopped.stage = 'stopped'; stopped.attempts = { recompose: 1, write: 5 }; stopped.stopped = '脚本编写 5 次仍未通过：合成原因';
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
  assert.match(collected.reviewed![0]!.notes[0]!, /^按您的选择没有使用 Plumb：命令写法由程序检查，.*由通用大模型审核，没有经过人工确认$/);
  assert.match(collected.reviewed![0]!.notes[1]!, /有 2 步命令，按命令树检查没有得出结论，也没有别的判断/);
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
  const notes = () => c.review!.filter((line) => line.includes('所以没有检查命令'));
  await next(state, '编写 00', withoutPlumb(t.run));
  assert.deepEqual(notes(), ['第 1 版自动化用例标为跳过，所以没有检查命令。请您确认这条用例本来就不用下发设备命令']);
  c.stage = 'writing';
  await next(state, '编写 00', withoutPlumb(t.run));
  assert.equal(notes().length, 1, 'the same plan version, checked again, adds nothing');

  // The next version has commands in no step: another reason, said as its own note.
  said = { review_required_count: 0, steps_checked: 0, checked: 1 };
  c.stage = 'writing'; c.attempts.write = 2;
  await next(state, '编写 00', withoutPlumb(t.run));
  assert.deepEqual(notes().slice(1), ['第 2 版自动化用例没有一步下发设备命令，所以没有检查命令。请您确认这条用例本来就不用下发设备命令']);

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
  const notes = () => c.review!.filter((line) => /^第 \d+ 版自动化用例有 \d+ 步命令，按命令树检查没有得出结论/.test(line));
  for (let again = 0; again < 3; again++) { c.stage = 'writing'; await next(state, '编写 00', withoutPlumb(t.run)); }
  assert.equal(notes().length, 1, 'three passes of one plan version through the check: one note');
  assert.match(notes()[0]!, /^第 1 版自动化用例有 2 步命令，按命令树检查没有得出结论/);
  steps = 1; c.stage = 'writing'; c.attempts.write = 2;
  await next(state, '编写 00', withoutPlumb(t.run));
  assert.deepEqual(notes().map((line) => /^第 (\d+) 版自动化用例有 (\d+) 步/.exec(line)!.slice(1)), [['1', '2'], ['2', '1']]);
  assert.equal(c.review!.filter((line) => line.startsWith('按您的选择')).length, 1, 'and the judge note stays one');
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
  assert.deepEqual([step.round, step.carried, step.reworked, step.actions.map((a) => a.label)], [2, [], ['01'], ['编写 01']]);
  const opened = t.calls.find((c) => c.tool === 'case-compile/open-compile.ts')!;
  assert.deepEqual(opened.args.slice(0, 4), ['--hub', 'http://127.0.0.1:9/mcp', '--judge', 'model']);
  assert.equal(opened.args.includes('--plumb'), false, 'no Plumb address is handed to the new run');
  assert.equal(opened.stdin, 'synthetic-token-1234\n%PLUMB_API_KEY%\n%JEV_API_KEY%\n', 'the Hub token, and the placeholder where each key would be: nothing is handed over that this compile does not use');
  assert.equal(state.judge, 'model', 'the new plan run is judged as the first was');
  assert.deepEqual(['00', '02'].map((k) => readFileSync(join('cases', k, 'ready', `${k}.json`), 'utf8')), ['{"plan":"00 round 1"}', '{"plan":"02 round 1"}'], 'what passed stays as it ran');
  await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"01 round 2"}');
  const written = await next(state, '编写 01', withoutPlumb(t.run));
  assert.deepEqual(written.ready, ['00', '01', '02'], 'the audit verdict of the brief is merged and the case is ready');
  const verify = t.calls.filter((c) => c.tool === 'case-compile/cmd-verify-plumb.ts');
  assert.deepEqual(verify.map((c) => [c.args, c.stdin]), [[['--plans', join('cases', '01', 'plan'), '--run', join('rework-2', 'plan-run'), '--tree-only'], undefined]], 'only the case written again is checked, against the new plan run, and no key is handed over');
  assert.deepEqual(t.calls.filter(asksPlumb), [], 'no tool that asks Plumb ran: no wake, no fidelity judgment, no command selection');
  const collected = await collect(state, 'plans-2');
  assert.deepEqual(readdirSync('plans-2').sort().map((name) => readFileSync(join('plans-2', name), 'utf8')), ['{"plan":"01 round 2"}']);
  assert.deepEqual(collected.reviewed!.map((row) => row.notes.some((note) => /^按您的选择没有使用 Plumb/.test(note))), [true], 'the case judged in this round says who judged');
});

test('judge model: a case that stops again leaves this compile through reopen, which opens the new plan run without Plumb, carries the others and judges the case written again as before', async () => {
  const { state, t } = await afterDevice(() => [], { judge: 'model', more: modelGates(['02']) });
  state.open = 'open-compile.json';
  const b = state.cases[1]!;
  b.stage = 'stopped'; b.attempts = { recompose: 1, write: 5 }; b.stopped = '脚本编写 5 次仍未通过：合成原因';
  const step = await reopen(state, { ...OPENED, judge: 'model' }, undefined, withoutPlumb(t.run));
  assert.match(step.message, /^新开脚本编写运行 run_01planplanplanplanplan01（reopen-1[\\/]open-compile\.json）：2 条就绪的自动化用例已原样沿用；停下的 1 条不进这次编译（01）/);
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
  // Both cases have just been written. Resume presents their saved tasks without replaying completed gates.
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'model' }, 'synthetic-model');
  for (const c of state.cases) {
    c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true;
    await mkdir(join('cases', c.k, 'plan'), { recursive: true }); await writeFile(join('cases', c.k, 'plan', `${c.plan.index}.json`), '{}');
  }
  state.cases[0]!.action = { label: '编写 00', subagent_type: 'case-compile:compile-writer', description: '合成任务' };
  state.cases[1]!.action = { label: '编写 01', subagent_type: 'case-compile:compile-writer', description: '合成任务' };
  writeFileSync('model.json', JSON.stringify(state));
  const loop = ['--hub', 'http://127.0.0.1:9/mcp', '--plumb', '%PLUMB_URL%'], stdin = ['synthetic-token-1234', '%PLUMB_API_KEY%'];
  const labels = (out: string) => (JSON.parse(out) as { actions: Array<{ label: string }> }).actions.map((a) => a.label);
  const resumed = await said(['resume', '--state', 'model.json', ...loop], stdin);
  assert.equal(resumed.code, 0, resumed.out);
  assert.deepEqual(labels(resumed.out), ['编写 00', '编写 01']);
  const nexted = await said(['next', '--state', 'model.json', '--finished', '编写 00', ...loop], stdin);
  assert.equal(nexted.code, 0, nexted.out);
  assert.deepEqual(labels(nexted.out), ['审计 00']);
  const second = await said(['next', '--state', 'model.json', '--finished', '编写 01', ...loop], stdin);
  assert.equal(second.code, 0, second.out);
  assert.deepEqual(labels(second.out), ['审计 01']);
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
/** What the notes of every case say where the user has chosen Jev. */
const JEV_NOTE = /^按您的选择由外部服务 Jev 判断，测试步骤、命令和手册片段会发给它。它的判断只作参考，没有经过人工确认；/;
const callsOf = (calls: Array<{ tool: string; args: string[]; stdin?: string }>, tool: string) => calls.filter((c) => c.tool === `case-compile/${tool}`);

test('judge jev: a written case runs the command check and the fidelity audit with the Jev judge and key, wakes nothing, says once who judged, and its verdict goes to the blind audit', async () => {
  await world(1);
  const jevVerdict = JSON.stringify({ steps: [{ n: 'a2', verdict: 'changed', step_indices: [1], rationale: '合成：Jev 判保持，不自动放行', model_judgment: { choice: '保持', confidence: 0.93, gate: { action: 'review', reason: 'source=uncalibrated' } } }] });
  let ready = false;
  const t = tools((tool) => {
    if (tool === 'cmd-verify-plumb.ts') return ok(JSON.stringify({ judge: 'jev', review_required_count: 3, blocked_count: 0 }));
    if (tool === 'fidelity-apply.ts') return ok(JSON.stringify(ready ? { ready: true, merged: [], attention: [], skipped: [] } : { ready: false, merged: [], attention: [{ file: '00.json', state: '未确认', message: '审核没有放行测试步骤 a2：合成理由' }], skipped: [] }));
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
  assert.match(c.review![0]!, JEV_NOTE);
  assert.match(c.review![1]!, /^第 1 版自动化用例有 3 步命令由 Jev 判断，只作参考，请您复核$/);
  assert.equal(c.review![2], 'Jev 对第 1 版自动化用例的判断只作参考，改由通用大模型审核');
  assert.equal((await readdir(join('cases', '00', 'audit'))).filter((name) => name.endsWith('.jev-review.json')).length, 1, 'what Jev had said is kept');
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
  assert.equal(c.review!.filter((line) => JEV_NOTE.test(line)).length, 1);
  assert.equal(c.review!.filter((line) => /^第 1 版自动化用例有 2 步命令由 Jev 判断/.test(line)).length, 1);
  steps = 1; c.stage = 'writing'; c.attempts.write = 2;
  await next(state, '编写 00', jevGates(t.run));
  assert.deepEqual(c.review!.flatMap((line) => { const found = /^第 (\d+) 版自动化用例有 (\d+) 步命令由 Jev 判断/.exec(line); return found ? [found.slice(1)] : []; }), [['1', '2'], ['2', '1']]);
  assert.equal(c.review!.filter((line) => JEV_NOTE.test(line)).length, 1);
});


// ---- Jev service failures keep the failed gate and its original plan ----

const SILENT = '暂时不可用：Jev 暂时不可用（timeout）：Jev 请求超时（30000 毫秒）；服务可能已经处理并计费。没有重发这个请求；请先确认是否要再问一次。稍后再启动 compile-flow 重试；自动化用例不用改。';
async function writingCases(state: PipelineState) {
  for (const [i, c] of state.cases.entries()) { c.stage = 'writing'; c.attempts = { recompose: 1, write: 1 }; c.record_accepted = true; await mkdir(join('cases', c.k, 'plan'), { recursive: true }); await writeFile(join('cases', c.k, 'plan', `0${i}.json`), '{}'); }
}






test('judge plumb: a call Plumb refuses stops the case at the first answer by the exit class of the tool, not by its words, and an explicit relaunch resumes the failed gate with its plan as it was', async () => {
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
  assert.deepEqual([zero!.judge_gate?.code, zero!.judge_gate?.exit_code], ['permission_denied', 77]);
  assert.equal(zero!.stopped, 'Plumb 没有接受这次调用，自动化用例没有改：命令验证：无权限：Authentication failed (key_expired)', 'what the service said, without the next steps of its line');
  // the same words under the exit class of an ordinary failure are a fault of the plan, which goes to one more writer
  const ordinary = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? bad(refusal) : undefined));
  const mended = await next(state, '编写 01', gates(ordinary.run));
  assert.deepEqual([one!.stage, one!.attempts.write, mended.actions.map((action) => action.label)], ['writing', 2, ['编写 01']]);
  service = 'up';
  const retried = await resumeJudge(state, '00');
  assert.deepEqual([zero!.stage, retried.actions.length, zero!.attempts.write], ['writing', 0, 1], 'back to its gates, not to a writer');
  const resumed = await resume(state, gates(t.run));
  assert.ok(resumed.ready.includes('00'), 'the next pass runs its gates again and the plan goes through');
});

test('judge jev: a device round, a reopen and a delivery volume open the next plan run as a Jev compile again, with the Jev key and no Plumb address, and the case written again goes through the Jev gates', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }], { judge: 'jev', more: (tool) => (tool === 'cmd-verify-plumb.ts' ? ok(JSON.stringify({ judge: 'jev', review_required_count: 1 })) : undefined) });
  // An open file that says another judge is not the file of this compile.
  await assert.rejects(rework(state, OPENED, 'returns-1', 'notes', jevGates(t.run)), /--open 记的判断方式是 plumb，这次编译的状态文件里是 jev/);
  const step = await rework(state, { ...OPENED, judge: 'jev' }, 'returns-1', 'notes', jevGates(t.run));
  assert.deepEqual([step.round, step.carried, step.reworked, step.actions.map((a) => a.label)], [2, [], ['01'], ['编写 01']]);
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
  b.stage = 'stopped'; b.attempts = { recompose: 1, write: 5 }; b.stopped = '脚本编写 5 次仍未通过：合成原因';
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
    assert.deepEqual([refused.actions.length, c.attempts.write, c.stage, c.judge_gate, woken()], [1, 2, 'writing', undefined, 0], judge);

    // A failure line that is only on standard output, with nothing on standard error, is not the tool's failure line either.
    said = { code: 1, stdout: '暂时不可用：这是报告里的一行', stderr: '' };
    c.stage = 'writing';
    const quoted = await next(state, '编写 00', g(t.run));
    assert.deepEqual([quoted.actions.length, c.attempts.write, c.stage, c.judge_gate, woken()], [0, 2, 'stopped', undefined, 0], judge);

    // The tool's own failure line is an outage: the case waits, and Plumb is woken where Plumb is the judge.
    said = bad('暂时不可用：服务这会儿答不了');
    c.stage = 'writing';
    const outage = await next(state, '编写 00', g(t.run));
    assert.deepEqual([outage.actions.length, c.stage, c.attempts.write, c.judge_gate?.stage, woken()], [0, 'stopped', 2, 'commands', 0], judge);
    assert.match(c.stopped!, /命令验证：暂时不可用：服务这会儿答不了/);
    assert.equal(c.judge_gate?.code, 'temporarily_unavailable');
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
    b.stage = 'stopped'; b.attempts = { recompose: 1, write: 5 }; b.stopped = '脚本编写 5 次仍未通过：合成原因';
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

test('judge jev: a key the client finds unusable as written stops the case under a head that says nothing was sent, not as a refusal by the service; an explicit relaunch resumes the failed gate', async () => {
  await world(1);
  const time = clockAt();
  let usable = false;
  const local = '无权限：Jev 密钥照现在的写法用不了（密钥为空、太长或含不允许的字符），没有发出任何请求（invalid_key）。请用户向管理员重新领取 Jev 密钥，保存为客户端密钥 JEV_API_KEY，再启动 compile-flow；自动化用例不用改。';
  const t = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? (usable ? ok(JSON.stringify({ judge: 'jev', review_required_count: 1 })) : gateErr('jev_key_unusable', local)) : undefined));
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
  await writingCases(state);
  const c = state.cases[0]!;
  const step = await next(state, '编写 00', jevGates(t.run, time));
  assert.equal(c.stage, 'stopped');
  assert.ok(c.stopped!.startsWith('Jev 密钥没有通过本地检查，没有发出任何请求，自动化用例没有改：命令验证：无权限：Jev 密钥照现在的写法用不了'), c.stopped);
  assert.ok(!c.stopped!.includes('没有接受密钥') && !c.stopped!.includes('拒绝了密钥'), 'the service refused nothing: it was never asked');
  assert.deepEqual([c.attempts.write, step.actions.length], [1, 0], 'no attempt was spent and no writer was started');
  usable = true;
  const retried = await resumeJudge(state, '00');
  assert.deepEqual([c.stage, retried.actions.length, retried.waiting?.map((w) => w.label)], ['writing', 0, ['编写 00']], 'back to its gates, not to a writer');
  assert.deepEqual((await resume(state, jevGates(t.run, time))).ready, ['00']);
});

test('judge jev: the note that the text of the case goes to TypeSafe is written when the first Jev request of the case is made, whatever the gates come to', async () => {
  const outcomes: Array<[string, ToolRun, (c: CaseState) => void]> = [
    ['no answer yet', gateErr('temporarily_unavailable', SILENT), (c) => assert.equal(c.stage, 'stopped')],
    ['the plan is sent back by the command gate', gateErr('invalid_parameters', '参数无效：Jev 命令验证未通过（阻断 1 处）：00.json:/steps/0 命令树核对未通过'), (c) => assert.deepEqual([c.stage, c.attempts.write], ['writing', 2])],
    ['the key is refused', gateErr('jev_key_refused', '无权限：Jev 拒绝了密钥（HTTP 401，unauthorized）：合成。请使用者向管理员重新领取 Jev 密钥'), (c) => assert.match(c.stopped!, /^Jev 没有接受密钥，自动化用例没有改：命令验证：/)],
    ['the request log cannot be written', gateErr('jev_log_failed', '参数无效：Jev 的请求记录没有写成（audit_failed）：合成。先修好请求记录的位置和权限'), (c) => assert.match(c.stopped!, /^Jev 的请求记录没有写成，自动化用例没有改：命令验证：/)],
  ];
  for (const [what, said, check] of outcomes) {
    await world(1);
    const t = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? said : undefined));
    const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
    await writingCases(state);
    const c = state.cases[0]!;
    await next(state, '编写 00', jevGates(t.run, clockAt()));
    check(c);
    assert.equal(c.review?.filter((line) => JEV_NOTE.test(line)).length, 1, `${what}: one note`);
  }
});

test('judge jev: a request log that cannot be written stops the case under its sentence, whichever category word the client gave it: no wait, no writer attempt, the plan as it was, and retry goes back to the gates', async () => {
  for (const head of ['参数无效', '暂时不可用']) {
    await world(1);
    const time = clockAt();
    let broken = true;
    const gate = head === '参数无效' ? 'cmd-verify-plumb.ts' : 'fidelity-plumb.ts';
    const stage = gate === 'cmd-verify-plumb.ts' ? 'commands' : 'fidelity';
    const t = tools((tool) => (tool === gate ? (broken ? gateErr('jev_log_failed', `${head}：Jev 的请求记录没有写成（audit_failed）：审计文件打不开或写不进。先修好请求记录的位置和权限，再启动 compile-flow；自动化用例不用改。`, head === '暂时不可用' ? SYSEXITS.EX_UNAVAILABLE : SYSEXITS.EX_DATAERR) : ok(JSON.stringify({ judge: 'jev', review_required_count: 1 }))) : undefined));
    const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
    await writingCases(state);
    const c = state.cases[0]!, planFile = join('cases', '00', 'plan', '00.json');
    await writeFile(planFile, '{"plan":"as the writer left it"}');
    const step = await next(state, '编写 00', jevGates(t.run, time));
    assert.deepEqual([c.stage, c.attempts.write, c.pending, step.actions.length, step.waiting], ['stopped', 1, undefined, 0, undefined], head);
    assert.ok(c.stopped!.startsWith('Jev 的请求记录没有写成，自动化用例没有改：' + (stage === 'commands' ? '命令验证：' : '场景保真审计：')), head);
    assert.deepEqual([c.judge_gate?.stage, c.judge_gate?.code], [stage, 'jev_log_failed']);
    assert.match(c.stopped!, /Jev 的请求记录没有写成（audit_failed）/);
    assert.equal(readFileSync(planFile, 'utf8'), '{"plan":"as the writer left it"}');
    broken = false;
    const retried = await resumeJudge(state, '00');
    assert.deepEqual([c.stage, c.attempts.write, retried.actions.length, retried.waiting?.map((w) => w.label)], ['writing', 1, 0, ['编写 00']], `${head}: back to its gates, not to a writer`);
    assert.deepEqual((await resume(state, jevGates(t.run, time))).ready, ['00'], head);
    assert.equal(t.calls.filter(call => call.tool === 'case-compile/cmd-verify-plumb.ts').length, stage === 'commands' ? 2 : 1, 'only the failed gate is entered again');
    assert.equal(c.attempts.write, 1);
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
  assert.deepEqual([step.actions.map((a) => [a.label, a.subagent_type]), c.stage, c.attempts.write, c.pending], [[['审计 00', 'case-fidelity:fidelity-auditor']], 'auditing', 1, undefined], 'the blind audit is asked, and nothing goes back to the writer');
  assert.deepEqual(c.review!.slice(1), [
    `第 1 版自动化用例有 2 步命令没有得到 Jev 的答复（${reason}），只按命令树检查过`,
    '第 1 版自动化用例有 1 步命令由 Jev 判断，只作参考，请您复核',
    `第 1 版自动化用例的测试步骤 2、3 没有得到 Jev 的答复（${reason}），改由通用大模型审核`,
  ]);
  assert.ok(c.review!.every((line) => !/^Jev 对.*的判断只作参考/.test(line)), 'no note says that Jev judged the case: it did not');
});

test('judge jev: a case whose fidelity state is over the budget of a Jev state was not put to Jev: the review notes say so, the blind audit is asked, and nothing goes back to the writer', async () => {
  await world(1);
  const report = { judge: 'jev', review_required_count: 1, results: [{ steps: [{ review_required: true }] }] };
  const summary = { judge: 'jev', checked: 1, written: [], over_budget: [{ file: '00.json', item: 'doc:00', verdict_present: false, steps: [{ n: '1', est_tokens: 40100, reduced_est_tokens: 39000 }, { n: '2', est_tokens: 41000, reduced_est_tokens: 39500 }, { n: '3', est_tokens: 33000, reduced_est_tokens: null }] }] };
  const stopped: ToolRun = { code: 1, stdout: JSON.stringify(summary), stderr: '参数无效：1 条自动化用例的保真核对题面超过给 Jev 的题面预算（32768 个估算 token，取自 InfoTest 给 Jev 题面定的预算，不是实测的服务上限），工具不在命令块中间截断，这些用例没有交给 Jev：00.json。' };
  const t = tools((tool) => (tool === 'cmd-verify-plumb.ts' ? ok(JSON.stringify(report)) : tool === 'fidelity-plumb.ts' ? stopped : undefined));
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'jev' }, 'synthetic-model');
  await writingCases(state);
  const c = state.cases[0]!, audits = join('cases', '00', 'audit');
  // The fidelity tool wrote the brief of the case and no verdict, as it does for a case it does not put to Jev.
  await mkdir(audits, { recursive: true }); await writeFile(join(audits, '00.aaaa1111.brief.json'), '{}');
  const step = await next(state, '编写 00', jevGates(t.run, clockAt()));
  assert.deepEqual([step.actions.map((a) => [a.label, a.subagent_type]), c.stage, c.attempts.write, c.pending], [[['审计 00', 'case-fidelity:fidelity-auditor']], 'auditing', 1, undefined], 'the blind audit is asked, and nothing goes back to the writer');
  assert.equal(c.review!.at(-1), '第 1 版自动化用例的内容太长，没有交给 Jev 判断，改由通用大模型审核');
  assert.ok(c.review!.every((line) => !/^Jev 对.*的判断只作参考/.test(line)), 'no note says that Jev judged the case: it did not');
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
  await writeFile('refused.json', JSON.stringify({ schema: 'merge-refused@1', plan_run: OPEN.plan_run, merge_run: 'run_01mergemergemergemerge0', cases: [{ item: 'doc:01', requirement: 'commands_known', words: '合成：命令不在命令树里', english: 'commands_known: unknown_command at /steps/3' }] }));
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
  const unheld = await recordNote({ dir: join('round', 'notes'), autoid, index: '00', round: 1, result: { ...result, evidence: '不在设备输出里' }, returns: returnsDir });
  assert.deepEqual([unheld.note, unheld.left], [{ judged: result.judged, cause: result.cause, remedy: result.remedy, round: 1 }, ['evidence: the passage is not in the device output of this round']], 'the conclusion is kept without the passage');
  assert.deepEqual(JSON.parse(readFileSync(join('round', 'analysis', '00.hints.json'), 'utf8')).left_out, unheld.left);
  await recordNote({ dir: join('round', 'notes'), autoid, index: '00', round: 1, result, returns: returnsDir });
  assert.equal(existsSync(join('round', 'analysis', '00.hints.json')), false, 'what an earlier hand-back left out is not said of this one');
  await assert.rejects(recordNote({ dir: 'notes', autoid, index: '../0', round: 1, result }), /Invalid --index/);
  const b64 = Buffer.from(JSON.stringify(result)).toString('base64');
  const okNote = await runPipe(['note', '--dir', 'notes-cli', '--autoid', autoid, '--index', '00', '--round', '1', '--returns', returnsDir, '--result', b64], []);
  assert.deepEqual([okNote.code, JSON.parse(okNote.out), okNote.err], [0, { written: join('notes-cli', '00.json'), autoid, round: 1 }, '']);
  const ownWords = await runPipe(['note', '--dir', 'notes-cli', '--autoid', autoid, '--index', '00', '--round', '1', '--returns', returnsDir, '--result', Buffer.from(JSON.stringify({ ...result, root_cause: '第 3 轮的脚本没有等应答。' })).toString('base64')], []);
  assert.deepEqual([ownWords.code, JSON.parse(ownWords.out).own_words], [0, { root_cause: ['第 3 轮', '脚本'] }], 'a conclusion is kept, and the words of the compile in its sentence for people are named');
  const found = await recordNote({ dir: 'notes', autoid, index: '00', round: 2, result: { ...result, root_cause: '设备不认这条命令。', attribution: 'target_side', defect_candidate: { expected: '合成', actual: line, repro: '重跑第 3 轮的计划。' } }, returns: returnsDir });
  assert.deepEqual([found.own, found.note.defect_candidate?.repro], [{ repro: ['第 3 轮', '计划'] }, '重跑第 3 轮的计划。'], 'so are those of how a defect is seen again, which the report gives too');
  const badB64 = await runPipe(['note', '--dir', 'notes-cli', '--autoid', autoid, '--index', '00', '--round', '1', '--result', '%%%%'], []);
  assert.equal(badB64.code, 64); assert.match(badB64.err, /^Invalid parameters:/); assert.doesNotMatch(badB64.err, /[\u4e00-\u9fff]/);
  const badRound = await runPipe(['note', '--dir', 'notes-cli', '--autoid', autoid, '--index', '00', '--round', '0', '--result', b64], []);
  assert.equal(badRound.code, 64); assert.match(badRound.err, /^Invalid parameters:/); assert.doesNotMatch(badRound.err, /[\u4e00-\u9fff]/);
  const badAttribution = await runPipe(['note', '--dir', 'notes-cli', '--autoid', autoid, '--index', '00', '--round', '1', '--result', Buffer.from(JSON.stringify({ ...result, attribution: 'nonsense' })).toString('base64')], []);
  assert.equal(badAttribution.code, 0);
  for (const part of ['attribution', 'nonsense', ...ATTRIBUTION]) assert.ok(badAttribution.out.includes(part), `what is left out names the position, the value received and every code allowed: ${part}`);
  const noJudged = await runPipe(['note', '--dir', 'notes-cli', '--autoid', autoid, '--index', '00', '--round', '1', '--result', Buffer.from(JSON.stringify({ ...result, judged: ' ' })).toString('base64')], []);
  assert.equal(noJudged.code, 65, 'a conclusion without its sentence is no conclusion');
  await writeFile(join(returnsDir, 'j', 'cases', autoid, 's.txt'), 'progress 10%\rprogress 100%\r\nready');
  for (const [evidence, held] of [['progress 10%progress 100%', false], ['progress 10%\rprogress 100%', true], ['progress 100%\nready', true]] as const) {
    const input = Buffer.from(JSON.stringify({ ...result, evidence })).toString('base64');
    const parsed = await runPipe(['note', '--dir', 'notes-cli', '--autoid', autoid, '--index', '00', '--round', '1', '--returns', returnsDir, '--result', input], []);
    assert.deepEqual([parsed.code, JSON.parse(parsed.out).left_out === undefined], [0, held], JSON.stringify(evidence));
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

test('T8.1: a plan that sends a command again the device refused is judged as any other, and a plan the audit calls changed stops', async () => {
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
        attention: fidelityVerdict === 'preserved' ? [] : [{ file: '00.json', state: '未确认', message: '判断错误，步骤 1 改动', english: 'the audit judges that the plan changes the scenario of the test step 1' }],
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
  assert.match(flagOf(writing, '--given')!, /\/record\/test_inputs\/actions\/0\/adaptation\/commands\/0/);

  // The command sent again goes on to the judges and the audit: the writer had what the device said of it in its task, and the self-check says it once more.
  const gatesBefore = gateCalls, repeats = { ...badPlan, slots: { plan: [{ ...badPlan.slots.plan[0]!, text: 'p, written again' }] } };
  await writeFile(join('cases', '00', 'plan', '00.json'), JSON.stringify(repeats));
  await next(state, '编写 00', gates(t.run));
  assert.ok(gateCalls > gatesBefore, 'the plan is judged as any other');
  assert.deepEqual([state.cases[0]!.stage, state.cases[0]!.device_rounds], ['ready', 1]);
  assert.deepEqual(state.cases[0]!.prior_rejections![0]!.sent_through, [{ object: 'dut0', method: 'cmd_config' }]);

  // A plan the audit calls changed is written once more in the round, with the words of the audit. The second one ends the case.
  state.cases[0]!.stage = 'writing';
  fidelityVerdict = 'changed';
  for (const [command, stage] of [['widget safe alt', 'writing'], ['widget safe other', 'stopped']] as const) {
    await writeFile(join('cases', '00', 'plan', '00.json'), JSON.stringify({ item: 'doc:00', handling: 'handled', slots: { plan: [{ text: 'p', quotes: [], data: { steps: [{ object: 'dut0', method: 'cmd_config', args: [command], keywords: {}, author_step_refs: ['1'] }], blocks: [], expects: [] } }] } }));
    const sentBack = await next(state, '编写 00', gates(t.run));
    assert.deepEqual([state.cases[0]!.stage, 'conflicts' in sentBack], [stage, false]);
    assert.match(stage === 'stopped' ? state.cases[0]!.carry! : flagOf(t.calls.findLast((c) => c.tool === 'case-compile/task-brief.ts')!.args, '--note')!, /changes the scenario of the test step 1/);
  }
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
  assert.equal(running.stopped_at_step, 'wait_returns');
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
  for (const [shown, state, released, said, reason] of [
    ['held', 'not_released', false, /^测试环境的预订没有释放。/, /仍被持有，没有释放/],
    ['free', 'released', true, /^测试环境的预订已释放。$/, /没有未过期的租约行/],
    ['unlisted', 'unknown', false, /^没能确认测试环境的预订有没有释放。/, /读不到这个预订的设备在 Hub 里还被不被持有/],
    ['refused', 'unknown', false, /^没能确认测试环境的预订有没有释放。/, /读不到这个预订的设备在 Hub 里还被不被持有/],
  ] as const) {
    view = shown; asked.length = 0;
    const dir = await folder();
    const result = await stopCompile({ statePath: join(dir, 'pipeline.json'), hub: hubUrl, openPath: join(dir, 'open-compile.json'), token: 'tok' });
    assert.deepEqual([result.booking?.state, result.environment_released], [state, released], shown);
    assert.match(result.lines.join(''), said, shown);
    assert.match(result.booking?.reason ?? '', reason, `${shown}: what the Hub said stands beside it for the model`);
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
  assert.deepEqual(second.lines, ['测试环境的预订之前已经释放。']);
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
  assert.deepEqual(both.result.lines, ['两份测试环境的预订都已释放。']);
  assert.deepEqual([checkpoint(both.dir).booking.run, checkpoint(both.dir).released_bookings], [GIVEN, [RECORDED, GIVEN]], 'the checkpoint says what the answer says, and records both as released');

  const brought = await stop({ booking: { run: GIVEN, acquired: false } });
  assert.deepEqual([asked, brought.result.bookings, brought.result.environment_released], [[RECORDED_CALL], [{ role: 'ran_on', run: RECORDED, state: 'released' }, { role: 'given', run: GIVEN, state: 'kept', asked: false }], false], 'the compile took its own booking and releases it; the booking this launch brought is left where it is');
  assert.deepEqual(brought.result.lines, ['编译开始时用的测试环境预订已释放。', '这次启动给的测试环境预订还保留着（是您预订的）。不用时可以要求释放。']);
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

  // The round that the compile is at has another booking since an earlier launch, which took it itself: a stop that is given none settles that one too.
  const later = await folder({ booking_acquired: undefined });
  await writeFile(join(later, 'round.json'), JSON.stringify({ schema: 'open-compile@1', plan_run: PLAN_RUN, booking: GIVEN, booking_acquired: true, inventory: 'doc:doc:bed-topology' }));
  await writeFile(join(later, 'pipeline.json'), JSON.stringify({ schema: 'compile-pipeline@1', plan_run: PLAN_RUN, plan_dir: join(later, 'plan-run'), open: join(later, 'round.json'), cases: [] }));
  asked.length = 0;
  const round = await stopCompile({ statePath: join(later, 'pipeline.json'), hub: hubUrl, openPath: join(later, 'open-compile.json'), token: 'tok' });
  assert.deepEqual([asked, round.bookings.map((b) => [b.role, b.run, b.state])], [[GIVEN_CALL], [['ran_on', RECORDED, 'kept'], ['round', GIVEN, 'released']]]);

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
async function bookingServer(t: { after: (fn: () => Promise<void>) => void }, plans: string[] = [], jobs?: (run: string) => unknown[]) {
  const { createServer } = await import('node:http');
  const asked: Array<{ booking: string; inventory: string }> = [], paths: string[] = [];
  const srv = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    paths.push(req.url ?? '');
    const successors = /^\/run-export\/(run_\w+)\/successors$/.exec(req.url ?? '');
    if (successors && plans.includes(successors[1]!)) { res.end(JSON.stringify({ schema: 'run-successors@1', run: successors[1], successors: [] })); return; }
    const ofRun = /^\/run-export\/(run_\w+)\/jobs$/.exec(req.url ?? '');
    if (ofRun && jobs) { res.end(JSON.stringify({ schema: 'run-jobs@1', run: ofRun[1], jobs: jobs(ofRun[1]!) })); return; }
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
  assert.deepEqual([hub.asked, brought.result.lines, brought.result.environment_released], [[], ['测试环境的预订还保留着（是您预订的）。不用时可以要求释放。'], false]);
  const forced = await settle({ releaseBooking: true }, { booking_acquired: undefined });
  assert.deepEqual([hub.asked.length, forced.result.lines], [1, ['测试环境的预订已释放。']]);
  const kept = await settle({ keepBooking: true });
  assert.deepEqual([hub.asked, kept.result.lines], [[], ['测试环境的预订按您的要求保留。']]);

  // This launch was given another booking: both are settled, the compile's first, and one the checkpoint records as released is not asked of the Hub again.
  const both = await settle({ booking: { run: GIVEN, acquired: true } });
  assert.deepEqual(hub.asked.map((row) => row.booking), [RECORDED, GIVEN]);
  assert.deepEqual(both.result.lines, ['两份测试环境的预订都已释放。']);
  hub.asked.length = 0;
  const later = await settleCompile({ statePath: join(both.dir, 'pipeline.json'), hub: hub.url, openPath: join(both.dir, 'open-compile.json'), token: 'tok', end: 'nothing_delivered', booking: { run: GIVEN, acquired: true } });
  assert.deepEqual([hub.asked, later.lines, later.environment_released], [[], ['两份测试环境的预订之前都已经释放。'], true]);

  // Devices that may still run hold the bookings: the Hub cannot say the jobs ended (no answer for the plan run named by the record: not found), so nothing is released.
  const unsure = await mkdtemp(join(tmpdir(), 'pipeline-settle-'));
  await writeFile(join(unsure, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, plan_run: 'run_01setlplan0000000000000002', booking: RECORDED, booking_acquired: true, inventory: 'doc:doc:bed-topology' }));
  hub.asked.length = 0;
  const held = await settleCompile({ statePath: join(unsure, 'pipeline.json'), hub: hub.url, openPath: join(unsure, 'open-compile.json'), token: 'tok', end: 'nothing_delivered' });
  assert.deepEqual([hub.asked, held.environment_released, held.active_remote_jobs_unknown, held.lines], [[], false, true, ['测试环境的预订还没有释放（没能查清设备上还有没有测试执行在做）。不用时可以要求释放。']]);
});

// Such a job was taken for one that is over: the stop said that nothing was at work on the devices, and gave the test environment back.
test('a stop with a test execution whose outcome is unknown says so and who settles it, and keeps the booking until that is done', async (t) => {
  const { settleCompile, stopCompile } = await import('./pipeline.ts');
  const PLAN_RUN = 'run_01setlplan0000000000000005', BOOKED = 'run_01setlbook0000000000000005', MERGE = 'run_01setlmerge000000000000005', JOB = 'a'.repeat(64);
  const job = { job: JOB, verification_run: MERGE, plan_run: PLAN_RUN, items: ['合成'], sha256: 'b'.repeat(64), ended: 'unknown', outcome: 'unknown', frozen: true, result: null, device_return: null, rows: null };
  let now: object = job;
  const hub = await bookingServer(t, [PLAN_RUN], () => [now]), dir = await mkdtemp(join(tmpdir(), 'pipeline-stop-lost-'));
  await writeFile(join(dir, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, plan_run: PLAN_RUN, booking: BOOKED, booking_acquired: true, inventory: 'doc:doc:bed-topology' }));
  const input = { statePath: join(dir, 'pipeline.json'), hub: hub.url, openPath: join(dir, 'open-compile.json'), runs: [MERGE], token: 'tok' };
  const stopped = await stopCompile(input);
  assert.deepEqual([hub.asked, stopped.environment_released, stopped.active_remote_jobs, stopped.active_remote_jobs_unknown], [[], false, [], true]);
  assert.equal(stopped.lost_remote_jobs, 1);
  const settled = await settleCompile({ ...input, end: 'nothing_delivered' });
  assert.deepEqual([hub.asked, settled.lines, settled.active_remote_jobs_unknown], [[], ['测试环境的预订还没有释放（有测试执行的结果不明，要管理员在 Hub 上处理）。不用时可以要求释放。'], true]);
  // Settled by an administrator, it is over.
  now = { ...job, ended: 'done', frozen: false };
  const after = await stopCompile(input);
  assert.deepEqual([hub.asked.map((row) => row.booking), after.environment_released, 'active_remote_jobs_unknown' in after, 'lost_remote_jobs' in after, after.active_remote_jobs], [[BOOKED], true, false, false, []]);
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
  assert.equal(taken.result.end, 'not_opened');

  const brought = await close({ booking: { run: GIVEN, acquired: false } });
  assert.deepEqual([hub.asked, brought.result.lines], [[], ['测试环境的预订还保留着（是您预订的）。不用时可以要求释放。']]);
  const asked = await close({ booking: { run: GIVEN, acquired: true }, keepBooking: true });
  assert.deepEqual([hub.asked, asked.result.lines], [[], ['测试环境的预订按您的要求保留。']]);
  const forced = await close({ booking: { run: GIVEN, acquired: false }, releaseBooking: true });
  assert.deepEqual([hub.asked, forced.result.lines], [[], ['测试环境的预订还保留着（是您预订的）。不用时可以要求释放。']], 'a release asked for is for a compile that is done, not for one that never opened');
  const none = await close({});
  assert.deepEqual([hub.asked, none.result.booking, none.result.bookings, none.result.lines, none.result.environment_released], [[], null, [], [], false]);

  // A compile that is open is not over: the open record names runs that hang under the booking, so nothing is released whatever the launch says.
  const open = await empty();
  await writeFile(join(open, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, plan_run: 'run_01setlplan0000000000000003', booking: OTHER, booking_acquired: true }));
  const going = await close({ booking: { run: GIVEN, acquired: true } }, open);
  assert.deepEqual([hub.asked, going.result.bookings.map((row) => [row.role, row.state, row.reason])], [[], [['ran_on', 'kept', '编译已经开始，还要继续'], ['given', 'kept', '编译已经开始，还要继续']]]);
  assert.deepEqual(going.result.lines, ['两份测试环境的预订都还没有释放（编译已经开始，还要继续）。不用时可以要求释放。']);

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

// Matrix row 518: the first case whose brief the Hub did not give ended there as one of which no task could be made, and was out of the compile.
test('a Hub that is not to be reached when the brief of a writer is due takes no case out: each keeps its place, the Hub is asked for one of them in a command, and the next command goes on', async () => {
  await world(3);
  let away = true;
  const t = tools(() => undefined), asked = () => t.calls.filter((call) => call.tool === 'case-compile/refresh-late.ts').length;
  const run: RunTool = (skill, tool, args, stdin) => { if (tool !== 'refresh-late.ts' || !away) return t.run(skill, tool, args, stdin); t.calls.push({ tool: `${skill}/${tool}`, args }); return Promise.resolve({ code: SYSEXITS.EX_UNAVAILABLE, stdout: '', stderr: '暂时不可用：合成：Hub 没有应答。稍后重试。' }); };
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  for (const c of state.cases) { c.stage = 'accepted'; c.record_accepted = true; }
  await writeFile(join('plan-run', 'briefs', '02.md'), '合成简报');
  const step = await resume(state, gates(run));
  assert.deepEqual([step.actions.map((a) => a.label), step.stopped, step.queued, step.all_done, asked()], [['编写 02'], [], 2, false, 1], 'the case whose brief is there needs no Hub');
  assert.deepEqual(step.unanswered, [{ label: '编写 00', reason: '暂时不可用：合成：Hub 没有应答。稍后重试。' }]);
  assert.match(step.message, /1 条在等 Hub 恢复，还没有开始编写/);
  away = false;
  const back = await resume(state, gates(run));
  assert.deepEqual([back.actions.map((a) => a.label).sort(), back.unanswered, state.cases.map((c) => c.stage)], [['编写 00', '编写 01', '编写 02'], undefined, Array(3).fill('writing')]);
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
  assert.deepEqual([step.round, step.reworked, step.carried], [2, ['01'], []]);
  assert.deepEqual([state.plan_dir, state.open], [join('rework-3', 'plan-run'), join('rework-3', 'open-compile.json')]);
  assert.equal(readFileSync(join('rework-2', 'marker.txt'), 'utf8'), 'pre-renew', 'existing pre-renew rework directory is left untouched');
});

test('a case taken in again under a new pack is not told what a check of the old pack said; what the device said of a round goes with it', async () => {
  const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })));
  await rm(join('cases', '01', 'ready'), { recursive: true }); await rm(join('cases', '02', 'ready'), { recursive: true });
  Object.assign(state.cases[1]!, { stage: 'excluded', excluded: '计划自检没有通过', stopped: '计划自检没有通过', carry: 'Local plan check failed: a rule of the old pack' });
  Object.assign(state.cases[2]!, { stage: 'accepted', carry: 'Its last run on the devices did not pass (verdict: fail)' });
  await renew(state, OPENED, {}, gates(t.run));
  const notes = t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts').map(({ args }) => [args[args.indexOf('--case') + 1], args.includes('--note') ? args[args.indexOf('--note') + 1]! : '']);
  assert.deepEqual(notes.map(([autoid]) => autoid), [state.cases[1]!.autoid, state.cases[2]!.autoid]);
  assert.doesNotMatch(notes[0]![1]!, /old pack/);
  assert.match(notes[1]![1]!, /Its last run on the devices did not pass/);
});

test('the draft an audit sent back is not audited again unless its writer changed it, or the compile goes on under another version of the pack: then its audit comes before any writer', async () => {
  const draft = (text: string) => JSON.stringify({ schema: 'plan-ir@1', item: 'doc:01', text });
  for (const [second, stage, audits] of [['round 2', 'stopped', 2], ['round 2, changed', 'ready', 3]] as const) {
    let applied = 0;
    const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }], { judge: 'model', more: (tool, args) => {
      if (tool === 'fidelity-brief.ts') writeFileSync(join(args[args.indexOf('--out') + 1]!, '01.x.brief.json'), '{}');
      if (tool !== 'fidelity-apply.ts') return undefined;
      applied++;
      return ok(JSON.stringify({ ready: applied > 2, merged: [], skipped: [], attention: applied > 2 ? [] : [{ file: '01.json', state: '未确认', message: '步骤 1 改动了作者的条件' }], rows: [] }));
    } });
    await rework(state, { ...OPENED, judge: 'model' }, 'returns-1', undefined, gates(t.run));
    const c = state.cases[1]!, plan = join('cases', '01', 'plan', '01.json');
    const audit = async () => { await writeFile(join('cases', '01', 'audit', '01.x.verdict.json'), '{}'); await next(state, '审计 01', gates(t.run)); };
    await writeFile(plan, draft('round 2')); await next(state, '编写 01', gates(t.run)); await audit();
    assert.deepEqual([c.stage, applied], ['auditing', 1], 'a second auditor judges it before it goes back');
    await audit();
    assert.equal(c.stage, 'writing', 'sent back once');
    await writeFile(plan, draft(second)); await next(state, '编写 01', gates(t.run));
    if ((c.stage as string) === 'auditing') await audit();
    assert.deepEqual([c.stage, applied], [stage, audits]);
    if (stage !== 'stopped') continue;
    assert.match(c.stopped!, /^独立审核退回后，编写模型没有改动自动化用例，不再重复审核。退回原因：步骤 1 改动了作者的条件/);
    for (const row of state.cases) if (row !== c) row.ready_sha256 = 'a'.repeat(64);
    const written = () => t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write')).length, before = written();
    await renew(state, { ...OPENED, judge: 'model', plan_run: NEXT_PLAN }, {}, gates(t.run));
    assert.deepEqual([c.stage, c.audit_rewrite, c.audit_rounds, readFileSync(plan, 'utf8')], ['auditing', undefined, undefined, draft('round 2')]);
    await audit();
    assert.deepEqual([c.stage, applied, written(), c.audit_before], ['ready', 3, before, undefined], 'let go, and nobody has written it again');
  }
});

// One case had passed twice when an audit sent its plan back. The plan that was written then failed, and its next writer saw two passes and no word on why their plan had been given up.
test('what an audit found in a plan that had passed on the device stays with that run when the case has another plan', async () => {
  const draft = (text: string) => JSON.stringify({ schema: 'plan-ir@1', item: 'doc:01', text }), found = `步骤 a1：${'保留。'.repeat(300)}反例：设备少列一行也会通过`;
  for (const passed of [true, false]) {
    const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })), { judge: 'model', more: (tool) => (tool === 'fidelity-apply.ts' ? ok(JSON.stringify({ ready: false, attention: [{ file: '01.json', state: '未确认', message: '合成：退回', english: found }], rows: [] })) : undefined) });
    const c = state.cases[1]!, audits = join('cases', '01', 'audit');
    Object.assign(c, { stage: 'auditing', audits: 1, ...(passed ? { device_passed: true, passed_before: 'returns-1' } : {}) });
    await mkdir(audits, { recursive: true }); await writeFile(join(audits, '01.x.brief.json'), '{}'); await writeFile(join('cases', '01', 'plan', '01.json'), draft('as it passed'));
    for (let n = 0; n < 2; n++) { await writeFile(join(audits, '01.x.verdict.json'), '{}'); await next(state, '审计 01', gates(t.run)); }
    assert.equal(c.stage, 'writing');
    const told = flagOf(t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write')).at(-1)!.args, '--refused-pass');
    assert.deepEqual([told === undefined, c.refused_pass?.in], [!passed, passed ? 'returns-1' : undefined]);
    if (!passed) continue;
    const { in: run, why } = JSON.parse(told!) as { in: string; why: string };
    assert.ok(run === 'returns-1' && why.length < 800 && /^\(\d+ characters before this are left out\) /.test(why) && why.endsWith('反例：设备少列一行也会通过'), 'an auditor says at the end what does not hold');
    await writeFile(join('cases', '01', 'plan', '01.json'), draft('written anew')); await next(state, '编写 01', gates(t.run));
    assert.deepEqual([c.stage === 'writing', JSON.stringify(c.refused_pass)], [false, told], 'what an audit finds in the new plan, which has not run, is nothing of that run');
  }
});

/** How a case can stand whose plan an audit sent back, and whether its writer has changed the plan file since. */
const SENT_BACK_WAYS: Array<[way: string, set: Record<string, unknown>, changed?: true]> = [
  ['its writer had changed nothing', { stage: 'writing' }],
  ['it waits for a writer', { stage: 'accepted' }],
  ['it was sent back twice', { stage: 'stopped', stop_kind: 'audit_refused', stopped: '合成' }],
  ['no writer has left anything', { stage: 'stopped', stop_kind: 'plan_missing', stopped: '合成', left_nothing: 'synthetic words' }],
  ['it waits for its next round', { stage: 'excluded', next_round: true, stop_kind: 'audit_refused', stopped: '合成', excluded: '合成' }],
  ['its writer had changed the file', { stage: 'writing' }, true],
];
const AS_SENT_BACK = 'An independent audit sent the plan of this case back: change what it names and keep the rest. The findings of the audit: a synthetic finding';

test('a plan that an audit sent back and nobody has changed is audited first under another version of the pack, and is judged once by the same one; a writer is told what an audit before found as that, and what the audit of now finds in its place', async () => {
  const draft = JSON.stringify({ schema: 'plan-ir@1', item: 'doc:01', text: 'as the audit read it' }), sent = JSON.stringify({ item: 'doc:01', slots: { plan: [{ data: { bucket: 'as the audit read it', recomposition: { receipt: 'rec:old' }, fidelity: { steps: [] } } }] } });
  for (const [version, before] of [['another', 'case-compile@1.0.0'], ['the same', 'case-compile@1.1.0']] as const) for (const form of ['draft', 'sent'] as const) for (const [way, set, changed] of SENT_BACK_WAYS) {
    const said = `${way}, ${version} version, ${form}`, audited: string[] = [];
    const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })), { judge: 'model', more: (tool, args) => {
      if (tool === 'fidelity-brief.ts') { audited.push(readFileSync(join(flagOf(args, '--plans')!, '01.json'), 'utf8')); writeFileSync(join(flagOf(args, '--out')!, '01.x.brief.json'), '{}'); }
      return tool === 'fidelity-apply.ts' ? ok(JSON.stringify({ ready: false, attention: [{ file: '01.json', state: '未确认', message: '合成：退回', english: 'a finding of now' }], rows: [] })) : undefined;
    } }), c = state.cases[1]!, plan = join('cases', '01', 'plan', '01.json'), held = form === 'draft' ? draft : sent;
    // The plan of 'ready' is an earlier one, which the devices have run.
    await writeFile(plan, changed ? held.replace('as the audit read it', 'half written') : held); await writeFile(join('plan-run', 'run.json'), JSON.stringify({ run: state.plan_run, pack: before }));
    Object.assign(c, { audit_note: AS_SENT_BACK, audit_refusal: '合成：以前的反例', audit_rewrite: 0, write_again: 0, carry: AS_SENT_BACK, draft_sha256: shaOf(held), ...set });
    const g = gates(async (skill, tool, args, stdin) => {
      const got = await t.run(skill, tool, args, stdin);
      if (tool === 'download-run.ts') { const out = flagOf(args, '--out')!, run = JSON.parse(readFileSync(join(out, 'run.json'), 'utf8')); writeFileSync(join(out, 'run.json'), JSON.stringify({ ...run, pack: 'case-compile@1.1.0' })); writeFileSync(join(out, 'late.json'), JSON.stringify({ schema: 'run-late@1', run: run.run, resolved_at: '2026-01-01T00:00:00Z', late: { inputs: [], refresh: null }, items: [{ id: 'doc:01', late: { recomposition: { receipt: 'rec:new', record_sha256: 'new' } } }] })); }
      return got;
    });
    const audit = async () => { await writeFile(join('cases', '01', 'audit', '01.x.verdict.json'), '{}'); await next(state, '审计 01', g); }, told = () => flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write'))!.args, '--note')!;
    const step = await renew(state, { ...OPENED, judge: 'model' }, {}, g);
    assert.deepEqual([state.cases[0]!.stage, state.cases[2]!.stage, c.stopped, c.excluded, c.next_round, c.audit_rounds], ['ready', 'ready', undefined, undefined, undefined, undefined], said);
    if (version === 'another' && !changed) {
      assert.deepEqual([c.stage, c.audits, step.actions.map((action) => action.label), audited.length], ['auditing', 1, ['审计 01'], 1], said);
      assert.ok(audited[0]!.includes('as the audit read it') && (form === 'draft' || audited[0]!.includes('rec:new') && !audited[0]!.includes('fidelity')), `${said}: the plan that was sent back, bound to the record of now: ${audited[0]}`);
      await audit(); await audit();
      assert.deepEqual([c.stage, c.attempts.write, c.audit_rewrite], ['writing', 1, 0], `${said}: no round is used up by it`);
      assert.match(told(), /^An independent audit sent the plan of this case back: change what it names and keep the rest\.\n- a finding of now$/, said);
    } else {
      assert.deepEqual([c.stage, audited.length], ['writing', 0], said);
      const judgedBefore = version === 'the same' && !changed;
      assert.equal(told(), judgedBefore ? AS_SENT_BACK : `An audit${version === 'another' ? ' under an earlier version of the pack' : ''} sent the plan of this case back, as the plan was then.\nThe findings of the audit: a synthetic finding`, said);
      if (!judgedBefore) {
        // It is told until another plan is there: a second renewal finds the writer at work and does not lose it.
        await renew(state, JSON.parse(readFileSync(state.open!, 'utf8')) as Record<string, unknown>, {}, g);
        assert.match(told(), /as the plan was then\.\nThe findings of the audit: a synthetic finding$/, said);
      }
    }
    // Handed in as it was: this pack has judged the plan where its audit sent it back, and the plan of a writer who had changed it is new to every audit.
    await next(state, '编写 01', g);
    assert.deepEqual([c.stage, c.stop_kind], changed ? ['auditing', undefined] : ['stopped', 'audit_refused'], said);
  }
});

test('where the checks of now send a plan back that an audit before had sent back too, its writer is told both, and only what its own check says once another plan is there', async () => {
  // The words of 3.41, those of 3.40, and any others.
  for (const [before, found] of [[AS_SENT_BACK, 'The findings of the audit: a synthetic finding'], ["An independent audit compared the plan of this case with the author's steps and sent it back: change what the audit names and keep the rest. The audit: a synthetic finding", 'The audit: a synthetic finding'], ['a synthetic finding', 'a synthetic finding']] as const) {
    let refuses = true;
    const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })), { more: (tool, args) => (tool === 'check-plan.ts' && refuses && flagOf(args, '--file') === join('cases', '01', 'plan', '01.json')
      ? { code: 1, stderr: 'Invalid parameters: 01.json failed local checks. Change the plan at the places that problems names.', stdout: JSON.stringify({ mode: 'plan', ok: false, file: '01.json', hub_checks: [{ check: 'synthetic' }], problems: [{ code: 'x', pointer: '/steps/3', message: 'a synthetic fault' }] }) } : undefined) }), c = state.cases[1]!;
    Object.assign(c, { stage: 'stopped', stop_kind: 'audit_refused', stopped: '合成', audit_note: before, carry: before });
    const told = () => flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write'))!.args, '--note')!;
    await renew(state, OPENED, {}, gates(t.run));
    assert.deepEqual([c.stage, t.calls.some((call) => /fidelity/.test(call.tool) && call.args.join(' ').includes(join('cases', '01')))], ['writing', false], 'no audit was made');
    assert.deepEqual(c.review, ['以前版本的审核退回过这份自动化用例，之后没有改动；现在重新检查和审核，没有通过才重新编写'], 'and the report does not say that one was');
    assert.equal(told(), `Your plan was handed in, and the checks as they are now send it back: change what is named and keep the rest. The checks: Local plan check failed: /steps/3: a synthetic fault\nAn audit under an earlier version of the pack sent the plan of this case back, as the plan was then.\n${found}`);
    await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"another"}'); await next(state, '编写 01', gates(t.run));
    assert.deepEqual([c.stage, told()], ['writing', 'The checks sent back the plan that is in the plan file: change what they name and keep the rest. Local plan check failed: /steps/3: a synthetic fault']);
    refuses = false;
    await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"a third"}'); await next(state, '编写 01', gates(t.run));
    assert.deepEqual([c.stage, c.audit_before], ['ready', undefined]);
  }
});

test('a plan that passed on the device and lies unchanged with its writer has passed all the same: a new pack audits it and asks nobody about earlier outputs, and a writer it comes back to is told what it is', async () => {
  const draft = (text: string) => JSON.stringify({ schema: 'plan-ir@1', item: 'doc:01', text }), plan = join('cases', '01', 'plan', '01.json');
  for (const [file, stage, held] of [['as it ran', 'auditing', 'passed'], ['changed by its writer', 'writing', 'new']] as const) {
    const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })), { judge: 'model', more: (tool, args) => {
      if (tool === 'check-plan.ts' && flagOf(args, '--file') === plan) return ok(JSON.stringify({ mode: 'plan', ok: true, past_outputs: ['a synthetic fact of an earlier output'] }));
      if (tool === 'fidelity-brief.ts') writeFileSync(join(flagOf(args, '--out')!, '01.x.brief.json'), '{}');
      return tool === 'fidelity-apply.ts' ? ok(JSON.stringify({ ready: false, attention: [{ file: '01.json', state: '未确认', message: '合成：退回', english: 'a finding of now' }], rows: [] })) : undefined;
    } }), c = state.cases[1]!, g = gates(t.run), writer = (name: string) => flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write'))!.args, name);
    // An audit after an earlier renewal sent it back, and its writer got it.
    await writeFile(plan, draft('as it ran'));
    Object.assign(c, { stage: 'accepted', device_passed: true, audit_note: AS_SENT_BACK, carry: AS_SENT_BACK });
    await resume(state, g);
    assert.deepEqual([c.stage, c.device_passed, writer('--held')], ['writing', undefined, 'passed']);
    await writeFile(plan, draft(file));
    await renew(state, { ...OPENED, judge: 'model' }, {}, g);
    assert.equal(c.stage, stage, file);
    if (stage === 'auditing') {
      assert.equal(c.review!.some((note) => note.includes('以前的设备输出')), false, String(c.review));
      for (const _ of [1, 2]) { await writeFile(join('cases', '01', 'audit', '01.x.verdict.json'), '{}'); await next(state, '审计 01', g); }
    }
    assert.deepEqual([c.stage, writer('--held')], ['writing', held], file);
    assert.doesNotMatch(writer('--note')!, /no device has run/);
  }
});

test('what an audit before found is over once a plan is released, also where the release was found by the next renewal and not by the launch that made it', async () => {
  const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })), { judge: 'model', more: (tool, args) => { if (tool === 'fidelity-brief.ts') writeFileSync(join(flagOf(args, '--out')!, '01.x.brief.json'), '{}'); return undefined; } }), c = state.cases[1]!;
  Object.assign(c, { stage: 'stopped', stop_kind: 'audit_refused', stopped: '合成', audit_note: AS_SENT_BACK, carry: AS_SENT_BACK });
  await renew(state, { ...OPENED, judge: 'model' }, {}, gates(t.run));
  assert.deepEqual([c.stage, c.audit_before !== undefined], ['auditing', true]);
  // The audit lets the plan go, and the launch ends before the state says so. The carry of the next renewal finds the release in the plan.
  await renew(state, JSON.parse(readFileSync(state.open!, 'utf8')) as Record<string, unknown>, {}, gates(t.run));
  assert.deepEqual([c.stage, c.audit_before], ['ready', undefined]);
});

// The audit of 3.41 sent back plans that had passed and that the audit of 3.42 let go. The task went on to say that an audit had sent them back.
test('beside the run in which a plan passed stands what the newest audit of that plan found: another finding takes the place of the first, a release takes it away, and neither does where the plan is another one', async () => {
  const draft = (text: string) => JSON.stringify({ schema: 'plan-ir@1', item: 'doc:01', text }), note = 'An independent audit sent the plan of this case back: change what it names and keep the rest.\n- a finding of before', plan = join('cases', '01', 'plan', '01.json');
  for (const [lets, other, left] of [[true, false, undefined], [false, false, 'a finding of now'], [true, true, 'a finding of before'], [false, true, 'a finding of before']] as const) {
    const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })), { judge: 'model', more: (tool, args) => {
      if (tool === 'fidelity-brief.ts') writeFileSync(join(flagOf(args, '--out')!, '01.x.brief.json'), '{}');
      return tool === 'fidelity-apply.ts' ? ok(JSON.stringify({ ready: lets, attention: lets ? [] : [{ file: '01.json', state: '未确认', message: '合成：退回', english: 'a finding of now' }], rows: [] })) : undefined;
    } }), c = state.cases[1]!, g = gates(t.run), audit = async () => { await writeFile(join('cases', '01', 'audit', '01.x.verdict.json'), '{}'); await next(state, '审计 01', g); };
    await writeFile(plan, draft('as it passed')); Object.assign(c, { stage: 'accepted', device_passed: true, passed_before: 'returns-1', audit_note: note, carry: note });
    await resume(state, g);
    assert.deepEqual([c.stage, c.refused_pass], ['writing', { in: 'returns-1', why: 'a finding of before' }]);
    if (other) await writeFile(plan, draft('another'));
    await renew(state, { ...OPENED, judge: 'model' }, {}, g);
    // A plan that its writer had changed is handed in before it is judged, and one that nobody has changed is judged at once.
    if (other) await next(state, '编写 01', g);
    while ((c.stage as string) === 'auditing') await audit();
    assert.deepEqual([c.stage, c.refused_pass?.why, c.refused_pass?.in], [lets ? 'ready' : 'writing', left, left && 'returns-1'], `${lets ? 'released' : 'sent back'}, ${other ? 'another plan' : 'the same plan'}`);
  }
});

// A check with a dozen problems, or one whose answer began with what it had looked at, gave the writer 900 characters of JSON that ended before the problems.
test('what a check of a plan or of a record found goes to the model in words: each problem whole, as many as there is room for, and the number of the others', async () => {
  const answer = (problems: unknown[], more = {}): ToolRun => ({ code: 1, stderr: 'Invalid parameters: failed local checks (cut). Change the plan at the places that problems names.', stdout: JSON.stringify({ ok: false, hub_checks: Array(40).fill({ check: 'synthetic', ran: true }), ...more, problems }) });
  const long = (n: number) => ({ pointer: `/steps/${n}`, message: `fault ${n} ${'x'.repeat(400)}.` });
  for (const [problems, words] of [[[long(1)], /^\/steps\/1: fault 1 x{400}$/], [[1, 2, 3, 4, 5].map(long), /^\/steps\/1: fault 1 x{400}; \/steps\/2: fault 2 x{400}; \/steps\/3: fault 3 x{400}; 2 more, which the check names$/],
    [[{ pointer: '/steps/1', message: 'y'.repeat(2_000) }, long(2)], /^\/steps\/1: y{1290}… \[710 more characters\]; 1 more, which the check names$/]] as const) {
    const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })), { more: (tool) => (tool === 'check-plan.ts' ? answer([...problems], { mode: 'plan' }) : undefined) }), c = state.cases[1]!;
    Object.assign(c, { stage: 'writing' }); await next(state, '编写 01', gates(t.run));
    const [, said] = /^The checks sent back the plan that is in the plan file: change what they name and keep the rest\. Local plan check failed: ([^]*)$/.exec(flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts')!.args, '--note')!)!;
    assert.match(said!, words);
  }
  await world(1);
  const t = tools((tool) => (tool === 'check-record.ts' ? answer([{ file: '00.json', pointer: '/preconditions/0', message: 'a fault of the record.' }, { file: '00.json', message: 'another' }, { file: '00.json', at: 'adapted[0].commands[1]', pointer: '/record/test_inputs/actions/2/adaptation/commands/1', message: 'adapted[0].commands[1]: a third' }, { file: '00.json', pointer: '/record/traceability/coverage', message: 'a fourth, whose place the recomposer does not see' }]) : undefined)), state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model');
  Object.assign(state.cases[0]!, { stage: 'recomposing', attempts: { recompose: 1, write: 0 } }); await writeFile(join('records', '00.json'), '{}');
  await next(state, '重组 00', gates(t.run));
  assert.equal(state.cases[0]!.carry, 'Local recomposition check failed: /preconditions/0: a fault of the record; 00.json: another; adapted[0].commands[1]: a third; a fourth, whose place the recomposer does not see');
});

test('a compile that goes on under a new pack sends no plan to the device that is known to fail there, whichever way the case had ended, and keeps the one that was never judged', async () => {
  const at = '2026-12-16 12:00:00 ', log = [`${at}host1 executes command: ls /tmp/first`, `${at}host1 executes command: cat /tmp/second`, `${at}#### Fail Num 1: fail to find A in : `, `${at}ls /tmp/first`].join('\n');
  const stopped = { stopped: '编写没有交回', excluded: '编写没有交回', prior: [{ plans: 'rework-2/prior-plans', returns: 'returns-1' }] };
  const same = '自动化用例和上一轮测试执行用的相同';
  /** Its file is the plan that ran. What the checks of the pack before said is not told under the new one. */
  const atWork = { stage: 'writing', excluded: undefined, carry: 'words of the old checks', ran_sha256: 'as it is' };
  const ways: Array<{ name: string; row: Record<string, unknown>; set: Record<string, unknown>; stale?: true; draft?: string; told?: RegExp; unchanged: string | null }> = [
    { name: 'stopped in a rework with a new draft', row: { verdict: 'fail' }, set: stopped, stale: true, draft: '{"plan":"01 a later draft"}', unchanged: '' },
    { name: 'stopped in a rework with nothing new', row: { verdict: 'fail' }, set: stopped, stale: true, unchanged: same },
    { name: 'stopped in a rework with nothing new, the cause at the device', row: { verdict: 'fail' }, set: { ...stopped, prior: [{ ...stopped.prior[0], attribution: 'target_side' }] }, stale: true, told: /puts the cause at the device\. The plan may be handed in as it is/, unchanged: '' },
    { name: 'used its device rounds', row: { verdict: 'fail' }, set: { gave_up: 'x', excluded: 'x', device_rounds: 3 }, told: /used its device rounds under an earlier version/, unchanged: same },
    { name: 'never sent', row: { verdict: 'inconc', sessions: { 'diag-34.txt': 'd.txt' }, report_check: { resolved: false } }, set: { gave_up: 'x', excluded: 'x', unsent_rounds: 3 }, told: /The runner sent the device nothing of the last plan\. Its reason: row=34 not_sent/, unchanged: same },
    { name: 'read other commands', row: { verdict: 'fail', log: 'm.txt' }, set: { gave_up: 'x', excluded: 'x', misread_rounds: 3 }, told: /were given the replies of other host commands \(ls \/tmp\/first\).*may be handed in as it is/, unchanged: '' },
    { name: 'a writer was at work, the cause at the device', row: { verdict: 'fail' }, set: { ...atWork, prior: [{ ...stopped.prior[0], attribution: 'target_side' }] }, stale: true, told: /^The failure analysis puts the cause at the device\. The plan may be handed in as it is/, unchanged: '' },
    { name: 'a writer was at work, the cause at the plan', row: { verdict: 'fail' }, set: { ...atWork, prior: [{ ...stopped.prior[0], attribution: 'producer_error' }] }, stale: true, unchanged: same },
    { name: 'came to no verdict', row: { verdict: 'none' }, set: { gave_up: 'x', excluded: 'x', unsettled_rounds: 3 }, unchanged: null },
    { name: 'came to no verdict in the round that is back', row: { verdict: 'none' }, set: { stage: 'ready' }, unchanged: null },
  ];
  for (const way of ways) {
    const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, ...way.row }, { item: c, verdict: 'pass' }]), c = state.cases[1]!;
    await writeFile(join('returns-1', 'm.txt'), log); await writeFile(join('returns-1', 'd.txt'), 'row=34 not_sent (unapproved_command)');
    if (way.draft) await writeFile(join('cases', '01', 'plan', '01.json'), way.draft);
    for (const row of state.cases) row.ready_sha256 = 'a'.repeat(64);
    Object.assign(c, { stage: 'excluded', ...way.set }); if (way.stale) delete c.ready_sha256;
    if (c.ran_sha256) c.ran_sha256 = createHash('sha256').update(readFileSync(join('cases', '01', 'plan', '01.json'))).digest('hex');
    await renew(state, OPENED, {}, gates(t.run));
    if (way.unchanged === null) { assert.equal(c.stage, 'ready', way.name); continue; }
    assert.equal(c.stage, 'writing', way.name);
    const brief = t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts').at(-1)!.args;
    if (way.told) assert.match(brief[brief.indexOf('--note') + 1]!, way.told, way.name);
    assert.ok(!brief.join(' ').includes('words of the old checks'), way.name);
    await next(state, '编写 01', gates(t.run));
    if (way.unchanged) await next(state, '编写 01', gates(t.run));
    if (way.unchanged) assert.ok(c.stopped?.includes(way.unchanged), `${way.name}: ${c.stage} ${c.stopped}`); else assert.notEqual(c.stage, 'stopped', `${way.name}: ${c.stopped}`);
  }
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
  assert.equal(cameOf(step).audited_again, 1);
  assert.equal(readFileSync(join('cases', '01', 'plan', '01.json'), 'utf8'), '{"plan":"01 carried"}', 'stripped plan is copied into plan/ before re-gating');
  assert.equal(t.calls.some((call) => call.tool === 'case-compile/check-plan.ts' && call.args.some((arg) => arg.includes(join('cases', '01', 'plan', '01.json')))), true, 're-gated through check-plan');
  assert.equal(t.calls.some((call) => call.tool === 'case-compile/open-compile.ts' && call.args.includes('--booking-fallback')), true, 'renew without explicit booking passes --booking-fallback yes');
});

test('a carried plan a newer check sends back goes to its writer with the reason; one that passed on the device is not held to a rule it has proved', async () => {
  const { state, t } = await afterDevice((ids) => ids.map((item, n) => ({ item, verdict: n === 2 ? 'none' : 'pass' })), { count: 4 });
  for (const n of [0, 1, 3]) state.cases[n]!.device_passed = true;
  const said: Record<string, string> = { '00': 'host_command_open', '01': 'method_forbidden', '02': 'host_command_open', '03': 'script_name_missing' };
  const run: RunTool = async (skill, tool, args, stdin) => {
    if (tool === 'check-plan.ts') { const k = /cases[\\/](\d\d)/.exec(args[args.indexOf('--file') + 1]!)![1]!; return { code: 65, stdout: JSON.stringify({ mode: 'plan', ok: false, problems: [{ code: said[k], pointer: '/steps/0', message: `synthetic ${said[k]}` }] }), stderr: '' }; }
    const out = await t.run(skill, tool, args, stdin);
    if (tool !== 'carry-plans.ts' || out.code !== 0) return out;
    const parsed = JSON.parse(out.stdout) as { carried: Array<{ fidelity?: string }> };
    for (const row of parsed.carried) row.fidelity = 'stripped';
    return { ...out, stdout: JSON.stringify(parsed) };
  };
  await renew(state, OPENED, {}, gates(run));
  assert.deepEqual(state.cases.map((c) => [c.stage === 'writing', c.stopped]), [[false, undefined], [true, undefined], [true, undefined], [false, undefined]]);
  const notes = t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write')).map((call) => call.args[call.args.indexOf('--note') + 1]!);
  assert.equal(notes.length, 2);
  for (const note of notes) assert.match(note, /Your plan was ready, and the checks as they are now send it back: .* The checks: .*synthetic/);
});

test('a plan taken along that no device has run goes to a writer where its check finds that earlier outputs speak against it, and may be handed in as it is; one that passed is not asked about', async () => {
  const { state, t } = await afterDevice((ids) => ids.map((item, n) => ({ item, verdict: n === 0 ? 'pass' : 'none' })));
  state.cases[0]!.device_passed = true;
  const fact = '/expects/1 looks for "limit 7". None of the 40 outputs of "show widget" in the earlier runs has it.';
  const run: RunTool = async (skill, tool, args, stdin) => {
    if (tool === 'check-plan.ts') return ok(JSON.stringify({ mode: 'plan', ok: true, problems: [], ...(/cases[\\/]0[01]/.test(args[args.indexOf('--file') + 1]!) ? { past_outputs: [fact] } : {}) }));
    const out = await t.run(skill, tool, args, stdin);
    if (tool !== 'carry-plans.ts' || out.code !== 0) return out;
    const parsed = JSON.parse(out.stdout) as { carried: Array<{ fidelity?: string }> };
    for (const row of parsed.carried) row.fidelity = 'stripped';
    return { ...out, stdout: JSON.stringify(parsed) };
  };
  await renew(state, OPENED, {}, gates(run));
  assert.deepEqual(state.cases.map((c) => c.stage === 'writing'), [false, true, false]);
  const notes = t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write')).map((call) => call.args[call.args.indexOf('--note') + 1]!);
  assert.equal(notes.length, 1);
  assert.equal(notes[0], `The plan in the plan file was taken along. The checks take it, and its self-check says this of the outputs of earlier runs: ${fact} The plan may be handed in as it is, or it may be changed.`);
  assert.deepEqual(state.cases[1]!.review, ['第 1 版自动化用例和以前的设备输出对不上，先由编写子代理决定要不要改']);
  // Handed in as it was, it goes on to its audit and does not come back to a writer.
  await next(state, '编写 01', gates(run));
  assert.deepEqual([state.cases[1]!.stage === 'writing', state.cases[1]!.stopped], [false, undefined]);
});

test('a plan that passed is not sent back for what its run has shown: that an output it only checks for an absent text was there', async () => {
  const { state, t } = await afterDevice((ids) => ids.map((item, n) => ({ item, verdict: 'pass', log: `${n}.txt`, sessions: {} })), { count: 2 });
  const log = (sent: string, answer: string): string => ['#######   step2: read', sent, '#### Success Num 1: successed to find text in : ', answer, 'DEMO#'].join('\n'), read = '192.0.2.10 - sends command in enable: show widget log';
  const ran = [log(read, 'start of buffer'), log(read, '')];
  for (const [n, c] of state.cases.entries()) { c.device_passed = true; await writeFile(join('returns-1', `${n}.txt`), ran[n]!); }
  const run: RunTool = async (skill, tool, args, stdin) => {
    if (tool === 'check-plan.ts') {
      const file = args[args.indexOf('--file') + 1]!, code = 'absence_alone';
      await writeFile(file, JSON.stringify({ slots: { plan: [{ data: { blocks: [{ call: { args: ['show widget log'] } }] } }] } }));
      return { code: 65, stdout: JSON.stringify({ mode: 'plan', ok: false, problems: [{ code, pointer: '/slots/plan/0/data/blocks/0/assertions/0', message: `synthetic ${code}` }] }), stderr: '' };
    }
    const out = await t.run(skill, tool, args, stdin);
    if (tool !== 'carry-plans.ts' || out.code !== 0) return out;
    const parsed = JSON.parse(out.stdout) as { carried: Array<{ fidelity?: string }> };
    for (const row of parsed.carried) row.fidelity = 'stripped';
    return { ...out, stdout: JSON.stringify(parsed) };
  };
  await writeFile('pipeline.json', JSON.stringify(state)); await writeFile('open-compile.json', JSON.stringify(OPENED));
  await renew(state, OPENED, {}, gates(run));
  assert.deepEqual(state.cases.map((c) => c.stage === 'writing'), [false, true]);
});

test('a carried plan that is checked again and is too long for Plumb goes to a blind audit, not back to its writer, though its audit of the run before was used', async () => {
  const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })));
  for (const c of state.cases) { c.device_passed = true; c.audits = 1; }
  // a brief an interrupted renewal left without a verdict is not taken for the audit of this one
  await mkdir(join('cases', '01', 'audit'), { recursive: true }); await writeFile(join('cases', '01', 'audit', '01.00000000.brief.json'), '{}');
  const run: RunTool = async (skill, tool, args, stdin) => {
    if (tool === 'fidelity-plumb.ts') {
      const audits = args[args.indexOf('--briefs') + 1]!, k = /cases[\\/](\d\d)/.exec(audits)![1]!;
      await mkdir(audits, { recursive: true }); await writeFile(join(audits, `${k}.abcd1234.brief.json`), '{}');
      return bad('参数无效：1 条自动化用例的保真检查题面超过 Plumb 的 2400 token 上限');
    }
    const out = await t.run(skill, tool, args, stdin);
    if (tool !== 'carry-plans.ts' || out.code !== 0) return out;
    const parsed = JSON.parse(out.stdout) as { carried: Array<{ fidelity?: string }> };
    for (const row of parsed.carried) row.fidelity = 'stripped';
    return { ...out, stdout: JSON.stringify(parsed) };
  };
  const step = await renew(state, OPENED, {}, gates(run));
  assert.deepEqual(state.cases.map((c) => c.stage), ['auditing', 'auditing', 'auditing']);
  assert.deepEqual(step.actions.map((a) => a.label).sort(), ['审计 00', '审计 01', '审计 02']);
  assert.deepEqual(readdirSync(join('cases', '01', 'audit')), ['01.abcd1234.brief.json']);
  assert.equal(t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write')).length, 0);
});

test('under a new pack a case that used its rounds is written again with its last plan, returns and analysis; the ones that passed are carried', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  state.cases[1]!.device_rounds = 2;
  const b = state.cases[1]!.autoid, before = state.plan_run;
  await writeFile(join('notes', '01.json'), JSON.stringify({ cases: { [b]: { judged: 'x', remedy: 'y', attribution: 'unattributed' } } }));
  await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
  assert.equal(state.cases[1]!.stage, 'excluded');
  const step = await renew(state, { ...OPENED, plan_run: state.plan_run }, {}, gates(t.run));
  assert.deepEqual([cameOf(step).carried, cameOf(step).to_write, cameOf(step).rewritten], [2, 1, 1]);
  const again = state.cases[1]!;
  assert.equal(again.stage, 'writing');
  assert.deepEqual([again.device_rounds, again.gave_up, again.excluded], [undefined, undefined, undefined]);
  assert.deepEqual(again.prior!.at(-1), { plans: join('renew-1', 'prior-plans'), returns: 'returns-1', notes: 'notes', attribution: 'unattributed' });
  assert.equal(JSON.parse(readFileSync(join('renew-1', 'prior-plans', '01.json'), 'utf8')).plan_run, before, 'the plan is stamped with the run it was judged in');
  const task = t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write'))!.args;
  assert.match(task[task.indexOf('--note') + 1]!, /written again with new rounds/);
  assert.deepEqual([task[task.indexOf('--round') + 1], task[task.indexOf('--round-limit') + 1]], ['2', '4'], 'one run behind it, and three rounds of its own');
});

test('under a new pack a case that left for a conflict with a specification stays out, and is written again once the user has ruled on it; one that left for a conflict with the manual is written again without a ruling', async () => {
  // The analysis of the run before named the same sentence of the test case as the one of the last run.
  const SPEC = `src:${'5'.repeat(64)}`, TWICE = { prior: [{ plans: 'plans-0', returns: 'returns-0', notes: 'notes-0' }] };
  const left = async (card: string, attribution: string | null = 'author_input', excluded: string = CLOSING.author_conflict, reference = SPEC, { manual = 'm', ...said }: { manual?: string; evidence?: string } = {}, set: object = TWICE) => {
    const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
    Object.assign(state.cases[1]!, { stage: 'excluded', excluded, device_rounds: 1, ...set });
    mkdirSync('notes', { recursive: true }); writeFileSync(join('notes', '01.json'), JSON.stringify({ round: 1, cases: { [state.cases[1]!.autoid]: { judged: 'x', remedy: 'y', ...(attribution === null ? {} : { attribution }), ...said, author_conflict: { author: 'a', manual, reference } } } }));
    mkdirSync('notes-0', { recursive: true }); writeFileSync(join('notes-0', '01.json'), JSON.stringify({ round: 1, cases: { [state.cases[1]!.autoid]: { judged: 'x', remedy: 'y', attribution: 'author_input', author_conflict: { author: 'a', manual: 'm', reference: SPEC } } } }));
    writeFileSync('scope.md', `# User verbatim scope (recorded by main session)\n${card.replace('<case>', state.cases[1]!.autoid)}\n`);
    const step = await renew(state, { ...OPENED, plan_run: state.plan_run }, {}, gates(t.run));
    const task = t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write'))?.args ?? [];
    return { left: state.cases[1]!, step, excluded: flagOf(t.calls.find((call) => call.tool === 'case-compile/open-compile.ts')!.args, '--exclude'), note: flagOf(task, '--note') };
  };
  const waits = await left('## Global\nUser decision: compile all cases');
  assert.deepEqual([waits.left.stage, waits.left.excluded, waits.left.device_rounds], ['excluded', CLOSING.author_conflict, undefined]);
  assert.equal(waits.excluded, waits.left.autoid);
  assert.equal(cameOf(waits.step).carried, 2);
  const older = (await left('## Global\nUser decision: compile all cases', 'author_input', CONFLICT_CLOSINGS_BEFORE[1])).left;
  assert.deepEqual([older.stage, older.excluded], ['excluded', CLOSING.author_conflict], 'as a folder of an earlier pack has it, in the words of today');
  const refused = await left('## Global\nUser decision: compile all cases', 'author_input', CONFLICT_CLOSINGS_BEFORE[0], 'tree:x', { manual: '目前不支持这个取值', evidence: 'This value is not supported.' });
  assert.deepEqual([refused.left.stage, refused.left.excluded, refused.excluded], ['excluded', CLOSING.unsupported, refused.left.autoid], 'what the manual and the device both say is not supported waits for nobody');
  // One whose rounds an earlier pack used up gets new ones where the device did not confirm the conflict, and where the Hub does not show the quotes to stand where the analysis says.
  for (const evidence of ['% timed out', 'This value is not supported.']) {
    const open = await left('## Global\nUser decision: compile all cases', 'target_side', '合成：轮次用完', 'tree:x', { manual: '目前不支持这个取值', evidence }, { gave_up: '合成：轮次用完', device_rounds: 3 });
    assert.deepEqual([open.left.stage, open.excluded], ['writing', undefined], evidence);
  }
  const ruled = await left('## Case <case>\nUser decision: test it as the author wrote it');
  assert.deepEqual([ruled.left.stage, ruled.left.excluded, ruled.excluded], ['writing', undefined, undefined]);
  assert.deepEqual([cameOf(ruled.step).to_write, cameOf(ruled.step).rewritten], [1, 1]);
  assert.match(ruled.note!, /The user has ruled on/);
  // An earlier pack ended the rounds of a case whose analysis had not settled the cause and asked for another run. Its writer is not told of a ruling that nobody gave.
  // Neither has one analysis settled a conflict with a specification, which it named in the last round of the case, nor two of them one with the manual: that is a reference, and the test case decides (decision 254).
  for (const [cause, reference, set] of [['unattributed'], [null], ['author_input', SPEC, {}], ['author_input', 'tree:x']] as const) {
    const unsettled = await left('## Global\nUser decision: compile all cases', cause, undefined, reference, undefined, set);
    assert.deepEqual([unsettled.left.stage, unsettled.left.excluded, unsettled.excluded], ['writing', undefined, undefined], `${cause} ${reference}`);
    assert.match(unsettled.note!, /Nobody has ruled on it/);
  }
});

// The user has ruled that the failure of a case is a defect of the device (functions/scope.ts): thirteen cases of one compile were written again for rounds that could change nothing, on 2026-12-24.
const ruledOn = (...cases: CaseState[]): void => writeFileSync('scope.md', `# User verbatim scope (recorded by main session)\n${cases.map((c) => `## Case ${c.autoid}\nUser decision (device defect): as reported for ${c.k}\n`).join('')}`);
const wordsFor = (c: CaseState): string[] => [`as reported for ${c.k}`];

test('a failure that the user has ruled a defect of the device is not written again with rounds left; one that an analysis alone lays on the device is, and so is a run that sent the device nothing', async () => {
  const { state, t } = await afterDevice(([a, b, c, d]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'fail' }, { item: d, verdict: 'inconc', sessions: { 'diag-1': 'diag.txt' } }], { count: 4 }), [, b, c, d] = state.cases as [CaseState, CaseState, CaseState, CaseState];
  await writeFile(join('returns-1', 'diag.txt'), 'the runner does not know this widget\n');
  for (const row of [b, c]) await writeFile(join('notes', `${row.plan.index}.json`), JSON.stringify({ round: 1, cases: { [row.autoid]: { round: 1, judged: 'x', remedy: 'y', attribution: 'target_side' } } }));
  ruledOn(b, d);
  const step = await rework(state, OPENED, 'returns-1', 'notes', gates(t.run));
  assert.deepEqual([b.stage, b.excluded, b.defect_ruled, b.device_rounds, b.gave_up], ['excluded', CLOSING.ruled_defect, wordsFor(b), 1, undefined]);
  assert.deepEqual([c, d].map((row) => [row.stage, row.defect_ruled]), [['writing', undefined], ['writing', undefined]]);
  assert.ok(flagOf(openCalls(t.calls)[0]!, '--exclude')!.split(',').includes(b.autoid));
  assert.match(step.message, /1 条用户已认定是设备的缺陷，不再重新编写（01）/);
});

test('in a run for delivery a case that does not pass for the second time leaves with the ruling of the user in the place of another round', async () => {
  for (const [ruled, stage, excluded] of [[true, 'excluded', CLOSING.ruled_defect], [false, 'writing', undefined]] as const) {
    const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]), b = state.cases[1]!;
    state.volume = { n: 2 }; b.volume_fails = 1;
    if (ruled) ruledOn(b);
    await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
    assert.deepEqual([b.stage, b.excluded, b.defect_ruled], [stage, excluded, ruled ? wordsFor(b) : undefined]);
  }
});

test('the ruling holds under a new pack whatever the case was at, unless the device has passed it since, and once it is gone from scope.md the case is written again with what it had', async () => {
  const { state, t } = await afterDevice((ids) => ids.map((item, n) => ({ item, verdict: n === 4 || n === 5 ? 'pass' : 'fail' })), { count: 6 }), [spent, writing, ready, refused, passed, plain] = state.cases as [CaseState, CaseState, CaseState, CaseState, CaseState, CaseState];
  await writeFile('open-compile.json', JSON.stringify(OPENED));
  const before = [{ plans: 'plans-0', returns: 'returns-0' }];
  Object.assign(spent, { stage: 'excluded', excluded: '测试执行 3 轮仍未通过', gave_up: '测试执行 3 轮仍未通过', device_rounds: 3, prior: structuredClone(before) });
  Object.assign(writing, { stage: 'writing', prior: structuredClone(before) });
  // Its plan of the next round is ready and has not run, in a round of its own.
  Object.assign(ready, { prior: structuredClone(before) });
  Object.assign(refused, { stage: 'excluded', excluded: '合成', stopped: '合成', stop_kind: 'audit_refused', next_round: true, audit_note: 'the audit said so', prior: structuredClone(before) });
  ruledOn(spent, writing, ready, refused, passed);
  const step = await renew(state, OPENED, {}, gates(t.run)), out = [spent, writing, ready, refused];
  for (const c of out) assert.deepEqual([c.stage, c.excluded, c.defect_ruled, c.stopped, c.stop_kind, c.next_round, c.gave_up, c.prior], ['excluded', CLOSING.ruled_defect, wordsFor(c), undefined, undefined, undefined, undefined, before], c.k);
  assert.deepEqual([passed, plain].map((c) => [c.stage, c.passed_before, c.defect_ruled]), [['ready', 'returns-1', undefined], ['ready', 'returns-1', undefined]]);
  assert.equal(flagOf(openCalls(t.calls).at(-1)!, '--exclude'), out.map((c) => c.autoid).join(','));
  assert.deepEqual(cameOf(step).ruled, someOf(0, 1, 2, 3));

  // Under the next pack again, where their runs are not looked for any more, and then the user takes the word on one of them back.
  await rm('open-compile.json');
  await renew(state, writtenOpen(state), {}, gates(t.run));
  assert.ok(out.every((c) => c.excluded === CLOSING.ruled_defect && c.prior!.length === 1));
  ruledOn(writing, ready, refused);
  const back = await renew(state, writtenOpen(state), {}, gates(t.run)), task = t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write'))!.args;
  assert.deepEqual([spent.stage, spent.excluded, spent.defect_ruled, spent.prior!.map((one) => one.returns)], ['writing', undefined, undefined, ['returns-0', 'returns-1']]);
  assert.match(flagOf(task, '--note')!, /has withdrawn that\. The case is written again/);
  assert.deepEqual([cameOf(back).back, cameOf(back).withdrawn], [1, someOf(0)]);
  assert.ok([writing, ready, refused].every((c) => c.excluded === CLOSING.ruled_defect));
});

// Two compiles that went on from an older pack sent 50 batches without a look at the test hosts, and nothing said so.
test('a compile that goes on from a pack that read no hosts has what it takes to read them after the renewal', async () => {
  const { state, t } = await afterDevice((autoids) => autoids.map((item, n) => ({ item, verdict: n ? 'pass' : 'fail' })));
  assert.deepEqual([state.host_reads, state.device_reads], [undefined, undefined]);
  const run: RunTool = async (skill, tool, args, stdin) => {
    const got = await t.run(skill, tool, args, stdin);
    if (tool !== 'download-run.ts') return got;
    const sources = join(flagOf(args, '--out')!, 'sources');
    mkdirSync(sources, { recursive: true });
    writeFileSync(join(sources, 'inventory.json'), JSON.stringify({ beds: [{ name: 'bed-a', devices: [{ name: 'host1', type: 'client' }, { name: 'host2', type: 'server' }, { name: 'dut0', type: 'dut' }] }] }));
    writeFileSync(join(sources, 'profile.json'), JSON.stringify({ bed: 'bed-a', seats: [{ object: 'dut0', device: 'dut0' }] }));
    return got;
  };
  await renew(state, OPENED, {}, gates(run));
  assert.deepEqual([state.host_reads?.hosts, state.host_reads?.bed, state.device_reads?.device], [['host1', 'host2'], 'bed-a', 'dut0']);
});

test('where the user has ruled on every case that is left, a renewal opens nothing', async () => {
  const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'fail' })), { count: 2 });
  ruledOn(...state.cases);
  const step = await renew(state, OPENED, {}, gates(t.run));
  assert.deepEqual([step.kept, openCalls(t.calls).length, state.cases.map((c) => c.excluded)], [true, 0, [CLOSING.ruled_defect, CLOSING.ruled_defect]]);
  assert.deepEqual(cameOf(step), { what: 'nothing_to_compile', ruled: 2 });
});

test('a ruling that was written while the case was written again takes effect at the next launch: the case leaves with the run that is opened without it, and a plan that is ready runs as it is', async () => {
  const { state, t } = await afterDevice(([a, b, c, d]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'fail' }, { item: d, verdict: 'fail' }], { count: 4 }), [, b, c, d] = state.cases as [CaseState, CaseState, CaseState, CaseState];
  await writeFile('open-compile.json', JSON.stringify(OPENED));
  await rework(state, OPENED, 'returns-1', 'notes', gates(t.run));
  assert.deepEqual([b, c, d].map((row) => row.stage), ['writing', 'writing', 'writing']);
  await writeFile(join('cases', '03', 'plan', '03.json'), '{"plan":"03 round 2"}'); await next(state, '编写 03', gates(t.run));
  ruledOn(b, d);
  const step = await resume(state, gates(t.run));
  assert.deepEqual([[b.stage, b.stop_kind], [c.stage], [d.stage, d.excluded]], [['stopped', 'defect_ruled'], ['writing'], ['ready', undefined]]);
  // Its writer brought no answer, and is put aside after the ruling was read.
  stopCase(state, '01', '编写 01 的子代理没有交回结果');
  assert.deepEqual([b.stage, b.stop_kind, b.stopped], ['stopped', 'defect_ruled', CLOSING.ruled_defect]);
  assert.deepEqual(step.actions.map((action) => action.label), ['编写 02']);
  await writeFile(join('cases', '02', 'plan', '02.json'), '{"plan":"02 round 2"}'); await next(state, '编写 02', gates(t.run));
  const opened = await reopen(state, writtenOpen(state), undefined, gates(t.run));
  assert.deepEqual([b.stage, b.excluded, b.defect_ruled, b.stopped, b.stop_kind, b.unwritten_rounds], ['excluded', CLOSING.ruled_defect, wordsFor(b), undefined, undefined, undefined]);
  assert.match(opened.message, /；1 条用户已认定是设备的缺陷，不再重新编写（01）/);
  // Of a case that is out of the round and would come back in the next one, the rework reads it.
  Object.assign(c, { stage: 'excluded', excluded: '合成', stopped: '合成', stop_kind: 'audit_refused', next_round: true }); ruledOn(b, c, d);
  const dir = join(dirname(state.plan_dir), 'returns-1');
  await returned(dir, [{ item: d.autoid, verdict: 'pass' }]);
  await rework(state, writtenOpen(state), dir, undefined, gates(t.run));
  assert.deepEqual([c.excluded, c.next_round, d.stage, d.excluded, state.volume], [CLOSING.ruled_defect, undefined, 'ready', undefined, { n: 1 }]);
});

test('once the others have ended a case whose ruling is gone from scope.md is written again with the rounds it has left, and one without any is out for that, unless another decision stands there', async () => {
  for (const words of ['', '用户决定：按用例原句测试。']) {
    const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'fail' }]), [a, b, c] = state.cases as [CaseState, CaseState, CaseState];
    await writeFile(join('notes', '01.json'), JSON.stringify({ round: 1, cases: { [b.autoid]: { round: 1, judged: 'x', remedy: 'y', attribution: 'target_side' } } }));
    c.device_rounds = 2; ruledOn(b, c);
    await rework(state, OPENED, 'returns-1', 'notes', gates(t.run));
    const volume = join(dirname(state.plan_dir), 'returns-1');
    await returned(volume, [{ item: a.autoid, verdict: 'pass' }]);
    await rework(state, writtenOpen(state), volume, undefined, gates(t.run));
    assert.deepEqual([state.volume!.result, b.excluded, c.excluded], ['passed', CLOSING.ruled_defect, CLOSING.ruled_defect]);
    await writeFile('pipeline.json', JSON.stringify(state));
    const waiting = async () => (await position({ state: 'pipeline.json', open: 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run' })).state!.waiting;
    assert.equal(await waiting(), undefined);
    await writeFile('scope.md', `# 使用者原话，由主会话记录\n\n## 用例 ${c.autoid}\n\n${words}\n`);
    assert.deepEqual((await waiting())!.map((one) => [one.k, one.reason]), [['01', '用户不再认定是设备的缺陷'], ['02', '用户不再认定是设备的缺陷']]);
    const step = await takeUp(state, writtenOpen(state), gates(t.run)), noteOf = (row: CaseState) => flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write') && call.args.includes(row.autoid))!.args, '--note')!;
    assert.deepEqual([b.stage, b.excluded, b.defect_ruled, b.device_rounds, b.prior!.map((one) => [one.returns, one.attribution])], ['writing', undefined, undefined, 1, [['returns-1', 'target_side']]]);
    assert.match(noteOf(b), /has withdrawn that/);
    if (words) {
      assert.deepEqual([c.stage, c.excluded, c.gave_up, c.defect_ruled, c.device_rounds, c.told], ['writing', undefined, undefined, undefined, undefined, [words]]);
      assert.match(noteOf(c), /^The user has decided on this case since it was last worked on/);
    } else assert.deepEqual([c.stage, c.excluded, c.gave_up, c.defect_ruled], ['excluded', '模型未找到解决方案：测试执行 3 轮仍未通过（最后一轮判定：未通过）', c.excluded, undefined]);
    assert.deepEqual(cameOf(step), { what: 'taken_up', withdrawn: someOf(1), ...(words ? { decided: someOf(2) } : {}) });
  }
});

test('a case that is out for a conflict is written again once scope.md has a decision on it: with new rounds, its last plan, the returns and the analysis of its last failure, wherever that was written', async () => {
  const { state, t } = await afterDevice(([a, b]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }], { count: 4 }), [a, b, c, d] = state.cases as [CaseState, CaseState, CaseState, CaseState];
  state.cases.forEach((row, n) => { row.batch = n < 2 ? 1 : 2; });
  // The rest of the round was opened anew after the case had failed, and it was analysed then: in the folder of the new run, where it did not run.
  Object.assign(c, { stage: 'stopped', stopped: '合成', stop_kind: 'no_session' });
  await reopen(state, OPENED, undefined, gates(t.run));
  const round = dirname(state.plan_dir), told = (attribution: string) => JSON.stringify({ round: 1, cases: { [b.autoid]: { round: 1, judged: 'x', remedy: 'y', root_cause: '合成的原因。', attribution, author_conflict: { author: '合成', manual: '合成', reference: entryOfPool } } } });
  const entryOfPool = `tree:${'a'.repeat(64)}/commands/pool@${'1'.repeat(64)}`;
  await mkdir(join(round, 'notes'), { recursive: true }); await writeFile(join(round, 'notes', '01.json'), told('author_input'));
  Object.assign(b, { stage: 'excluded', excluded: CLOSING.author_conflict, device_rounds: 3, unwritten_rounds: 0 }); delete b.failed_in;
  // The workbooks of the two others have passed as a whole, each in a run of its own.
  state.volume = { n: 1, result: 'passed' }; for (const row of [a, d]) { await returned(`whole-${row.k}`, [{ item: row.autoid, verdict: 'pass' }]); Object.assign(row, { passed_in: `whole-${row.k}`, whole: true }); }
  const at = async () => { await writeFile('pipeline.json', JSON.stringify(state)); return (await position({ state: 'pipeline.json', open: 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run' })).state!; };
  const card = (words: string) => writeFile('scope.md', `# 使用者原话，由主会话记录\n\n## 用例 ${b.autoid}\n\n${words}\n`);
  assert.equal((await at()).waiting, undefined, 'nobody waits for the user');
  await card('用户决定（设备缺陷）：合成'); assert.equal((await at()).waiting, undefined, 'that is another word, and has a step of its own');
  await card('用户决定：按用例原句测试。');
  assert.deepEqual((await at()).waiting, [{ k: '01', autoid: b.autoid, reason: '用户已经写了决定', decided: true }]);
  const step = await takeUp(state, writtenOpen(state), gates(t.run)), task = t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write'))!.args;
  assert.deepEqual(cameOf(step), { what: 'taken_up', decided: someOf(1) });
  assert.deepEqual([b.stage, b.excluded, b.device_rounds, b.unwritten_rounds, b.told, a.stage, c.excluded], ['writing', undefined, undefined, undefined, ['用户决定：按用例原句测试。'], 'ready', c.excluded]);
  assert.deepEqual([flagOf(task, '--prior-returns'), flagOf(task, '--prior-notes'), b.prior!.map((one) => [one.returns, one.notes, one.attribution])], ['returns-1', join(round, 'notes'), [['returns-1', join(round, 'notes'), 'author_input']]]);
  assert.match(flagOf(task, '--note')!, /^The user has decided on this case since it was last worked on, and it begins its rounds anew\. The decision is in the task file/);
  // Where every case is out the compile delivers nothing, and the position says how each ended. Case 2 had stopped before it ran.
  for (const row of [a, b, d]) Object.assign(row, { stage: 'excluded', excluded: CLOSING.author_conflict });
  const { excluded, undelivered } = await at(), line = (row: CaseState, cause: string) => `- ${row.autoid} ${row.title}：${cause}`;
  assert.deepEqual(excluded.map(({ autoid, cause }) => [autoid, cause]), [[a.autoid, ATTRIBUTION_CAUSE.author_input], [b.autoid, '合成的原因。'], [c.autoid, stopCause('no_session')], [d.autoid, ATTRIBUTION_CAUSE.author_input]]);
  assert.deepEqual(undelivered, ['通过 0 条，因用例和手册或规格书不一致放弃 3 条，没有执行 1 条。', '', '用例和手册或规格书不一致，放弃 3 条：', line(a, ATTRIBUTION_CAUSE.author_input), line(b, '合成的原因。'), line(d, ATTRIBUTION_CAUSE.author_input), '', '这些原因没有经过人工确认。',
    '', '没有执行的 1 条：', line(c, stopCause('no_session')), '']);
});

test('a ruling on a case that is out for another reason is taken in at the next launch too, when the others have ended and no step opens a run', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]), [a, b, c] = state.cases as [CaseState, CaseState, CaseState];
  await writeFile('open-compile.json', JSON.stringify(OPENED)); b.device_rounds = 2;
  await rework(state, OPENED, 'returns-1', 'notes', gates(t.run));
  const volume = join(dirname(state.plan_dir), 'returns-1');
  await returned(volume, [a, c].map((row) => ({ item: row.autoid, verdict: 'pass' })));
  await rework(state, writtenOpen(state), volume, undefined, gates(t.run));
  assert.deepEqual([state.volume!.result, b.stage, b.excluded], ['passed', 'excluded', b.gave_up]);
  const at = async () => { await writeFile('pipeline.json', JSON.stringify(state)); return (await position({ state: 'pipeline.json', open: 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run' })).state!; };
  assert.deepEqual([(await at()).ruled_since, (await at()).waiting], [undefined, undefined]);
  // Also one for a case that passed, which stays as it is.
  ruledOn(b, c);
  assert.deepEqual([(await at()).ruled_since, (await at()).waiting], [['01'], undefined]);
  const runs = t.calls.length, step = await takeUp(state, writtenOpen(state), gates(t.run));
  assert.deepEqual([step.kept, cameOf(step), t.calls.length - runs], [true, { what: 'ruled', cases: someOf(1) }, 0]);
  assert.deepEqual([b.excluded, b.defect_ruled, b.gave_up, c.stage], [CLOSING.ruled_defect, wordsFor(b), undefined, 'ready']);
  assert.equal((await at()).ruled_since, undefined);
});

// On 2026-12-24 the history of such a case had its last run twice, once as the round of a plan that no device had run, and its writer was not told what the audit had found.
test('a case that has ended without a run, or without a conclusion, since its last failure comes back with its history as it is: a decision of the user, or a renewal, does not give it that run a second time', async () => {
  const FOUND = 'An independent audit sent the plan of this case back: change what it names and keep the rest.\n- synthetic finding', words = '\n\n用户决定：按用例原句测试。\n';
  const ended = async (decidedBefore = false) => {
    const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'fail' }]), [a, b, c] = state.cases as [CaseState, CaseState, CaseState];
    await writeFile('open-compile.json', JSON.stringify(OPENED));
    await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
    for (const row of [b, c]) { await writeFile(join('cases', row.k, 'plan', `${row.k}.json`), `{"plan":"${row.k} round 2"}`); await next(state, `编写 ${row.k}`, gates(t.run)); }
    // The audits of the second end its round. The plan of the third runs three times, and no run comes to a conclusion.
    Object.assign(b, { stage: 'excluded', excluded: STOPS.audit_refused, carry: FOUND, audit_rounds: 1 }); delete b.ready_sha256;
    for (let n = 1; n <= MAX_ROUNDS; n++) {
      const dir = join(dirname(state.plan_dir), 'returns-1');
      if (decidedBefore && n === MAX_ROUNDS) await writeFile('scope.md', `# 使用者原话，由主会话记录\n\n## 用例 ${c.autoid}${words}`);
      await returned(dir, [{ item: c.autoid, verdict: 'none' }]); await rework(state, writtenOpen(state), dir, undefined, gates(t.run));
    }
    if (!decidedBefore) assert.match(c.excluded!, /^同一份自动化用例 3 次测试执行都没有得出结论/);
    assert.deepEqual([b, c].map((row) => row.prior!.map((one) => one.returns)), [['returns-1'], ['returns-1']]);
    if (state.volume && !decidedBefore) { const dir = join(dirname(state.plan_dir), 'returns-1'); await returned(dir, [{ item: a.autoid, verdict: 'pass' }]); await rework(state, writtenOpen(state), dir, undefined, gates(t.run)); }
    const task = (row: CaseState, name: string) => { const call = t.calls.findLast((one) => one.tool === 'case-compile/task-brief.ts' && one.args.includes('write') && one.args.includes(row.autoid)); return call && flagOf(call.args, name); };
    return { state, t, b, c, task };
  };
  const decided = await ended(), DECIDED = 'The user has decided on this case since it was last worked on, and it begins its rounds anew. The decision is in the task file';
  await writeFile('scope.md', `# 使用者原话，由主会话记录\n${[decided.b, decided.c].map((row) => `\n## 用例 ${row.autoid}${words}`).join('')}`);
  const planOfCase = (row: CaseState) => readFileSync(join('cases', row.k, 'plan', `${row.k}.json`), 'utf8'), before = [decided.b, decided.c].map(planOfCase);
  await takeUp(decided.state, writtenOpen(decided.state), gates(decided.t.run));
  assert.deepEqual([decided.b, decided.c].map(planOfCase), before, 'each writer goes on from the plan its case has');
  for (const [row, held, note] of [[decided.b, 'new', `${DECIDED}. ${FOUND}`], [decided.c, 'silent', DECIDED]] as const) {
    assert.deepEqual([row.stage, row.prior!.map((one) => one.returns), decided.task(row, '--prior-returns'), decided.task(row, '--held'), decided.task(row, '--note')], ['writing', ['returns-1'], 'returns-1', held, note]);
  }
  // What its writer leaves is another plan, which has not run.
  await writeFile(join('cases', '02', 'plan', '02.json'), '{"plan":"02 round 3"}'); await next(decided.state, '编写 02', gates(decided.t.run));
  assert.equal(decided.c.unsettled_rounds, undefined);

  // Where the decision stands there when the third of these runs is back, the case is written again at once, from the same history.
  const { c, task } = await ended(true);
  assert.deepEqual([c.stage, c.excluded, c.prior!.map((one) => one.returns), task(c, '--prior-returns'), task(c, '--held'), task(c, '--note')], ['writing', undefined, ['returns-1'], 'returns-1', 'silent', DECIDED]);

  // Nobody has found anything against a plan that came to no conclusion: a newer version of the pack takes it along as it is.
  const renewed = await ended(), writers = renewed.t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes(renewed.c.autoid)).length;
  await renew(renewed.state, { ...writtenOpen(renewed.state), plan_run: renewed.state.plan_run }, {}, gates(renewed.t.run));
  assert.deepEqual([renewed.c.stage, renewed.c.gave_up, renewed.c.prior!.length, renewed.t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes(renewed.c.autoid)).length - writers], ['ready', undefined, 1, 0]);
  assert.equal(renewed.b.prior!.length, 1);
});

// On 2026-12-24 a compile left out a case that it had delivered as passed, for a ruling on such a failure, and told the writer that it sent for it later that no device had run its plan.
test('a run that was set aside with a whole run is none of its cases: no ruling is about it, also after a renewal, and no case comes back from it', async () => {
  const aside = async () => {
    const made = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]), { state } = made, run = 'run_01wholewholewholewhole01', file = join('returns-1', 'index.json');
    await writeFile(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), run }));
    for (const c of state.cases) c.device_passed = true;
    Object.assign(state, { volume: { n: 3, result: 'passed' }, whole: { n: 3, from: 1, result: 'failed', apart: {}, missed: ['01'], written: [] }, whole_aside: [run] });
    return made;
  };
  const { state, t } = await aside(), b = state.cases[1]!;
  ruledOn(b);
  for (let n = 1; n <= 2; n++) {
    await renew(state, n === 1 ? { ...OPENED, plan_run: state.plan_run } : { ...writtenOpen(state), plan_run: state.plan_run }, {}, gates(t.run));
    assert.deepEqual([b.stage, b.excluded, b.device_passed], ['ready', undefined, true], `renewal ${n}`);
  }
  const out = await aside(), c = out.state.cases[1]!;
  Object.assign(c, { stage: 'excluded', excluded: STOPS.audit_refused }); delete c.device_passed;
  const others = out.state.cases.filter((row) => row !== c); await returned('returns-0', others.map((row) => ({ item: row.autoid, verdict: 'pass' }))); for (const row of others) Object.assign(row, { passed_in: 'returns-0', whole: true });
  await writeFile('scope.md', `## 用例 ${c.autoid}\n\n用户决定：按用例原句测试。\n`); await writeFile('open-compile.json', JSON.stringify(OPENED));
  await takeUp(out.state, OPENED, gates(out.t.run));
  assert.deepEqual([c.stage, c.prior], ['writing', undefined]);
});

test('a plan that came to no conclusion and then failed is told as the one that failed where a renewal comes before the rework of that round', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]), b = state.cases[1]!;
  b.unsettled_rounds = 1;
  await renew(state, { ...OPENED, plan_run: state.plan_run }, {}, gates(t.run));
  const task = t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write') && call.args.includes(b.autoid))!.args;
  assert.deepEqual([b.stage, flagOf(task, '--prior-returns'), flagOf(task, '--held'), b.unsettled_rounds], ['writing', 'returns-1', 'ran', undefined]);
});

test('a case whose ruling came while its writer was at work, and is withdrawn before a renewal, is written again from the draft it has and with what its writer was told', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]), [, b] = state.cases as [CaseState, CaseState, CaseState];
  await writeFile('open-compile.json', JSON.stringify(OPENED));
  await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
  const told = b.carry; assert.ok(told);
  await writeFile(join('cases', '01', 'plan', '01.json'), '{"plan":"01 begun"}');
  ruledOn(b); await resume(state, gates(t.run));
  await reopen(state, writtenOpen(state), undefined, gates(t.run));
  assert.deepEqual([b.stage, b.excluded], ['excluded', CLOSING.ruled_defect]);
  await writeFile('scope.md', '');
  await renew(state, { ...writtenOpen(state), plan_run: state.plan_run }, {}, gates(t.run));
  const task = t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write') && call.args.includes(b.autoid))!.args;
  assert.deepEqual([b.stage, b.prior!.map((one) => one.returns), flagOf(task, '--held')], ['writing', ['returns-1'], 'new']);
  assert.match(flagOf(task, '--note')!, /^The user had ruled that the failure of this case is a defect of the device, and has withdrawn that\./);
  assert.ok(flagOf(task, '--note')!.endsWith(told), flagOf(task, '--note'));
  assert.equal(readFileSync(join('cases', '01', 'plan', '01.json'), 'utf8').trim(), '{"plan":"01 begun"}');
});

test('a renewal before the rework of the round that is back leaves a conflict with a specification that two analyses have named to a ruling too, and writes the case again where scope.md holds one; any other conflict waits when no round is left', async (t) => {
  const { createServer } = await import('node:http'), { RETURNS_FORMAT } = await import('../functions/returns-format.ts');
  const MERGE = `run_01${'b'.repeat(24)}`, plan = `run_01${'a'.repeat(24)}`, root = 'c'.repeat(64), workbook = 'e'.repeat(64), author = '配置合成间隔 61', stated = '间隔只可取 1 到 60', reference = `tree:${root}/manual/interval@${'1'.repeat(64)}`;
  const sum = (body: string) => createHash('sha256').update(body), ran = 'Interval out of range.\n';
  let answers: Record<string, string> = {};
  const hub = createServer((req, res) => { const body = answers[req.url ?? '']; if (body === undefined) res.statusCode = 404; else res.setHeader('content-digest', `sha-256=:${sum(body).digest('base64')}:`); res.end(body ?? '{}'); });
  await new Promise<void>((resolve) => hub.listen(0, '127.0.0.1', resolve)); t.after(() => { hub.close(); });
  const recompose = `run_01${'d'.repeat(24)}`, line = '间隔默认 60，更大的值只计数', spec = `src:${sum(line).digest('hex')}`;
  // `of`: whose line is the second quote. `before`: the sentence of the test case that the analysis of the run before named. `rounds`: the device rounds of the case before this one. `unsupported`: the manual and the device
  // both say that it is not supported, and the analysis lays the failure on this.
  const settled = async (card: string, { by = 'renew', of = reference, before, rounds = 0, unsupported, spent, invented }: { by?: 'renew' | 'rework'; of?: string; before?: string; rounds?: number; unsupported?: Attribution; spent?: boolean; invented?: string } = {}) => {
    const refusal = 'Intervals over 60 are not supported.', log = unsupported === undefined ? ran : refusal + '\n', source = sum(log).digest('hex'), manual = unsupported === undefined ? stated : '目前不支持大于 60 的间隔';
    const { state, t: used } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'fail' }]), [, b, c] = state.cases as [CaseState, CaseState, CaseState];
    state.plan_run = plan; await writeFile(join('plan-run', 'run.json'), readFileSync(join('plan-run', 'run.json'), 'utf8').replaceAll(OPEN.plan_run, plan));
    const index = JSON.parse(readFileSync(join('returns-1', 'index.json'), 'utf8'));
    Object.assign(index, { format: RETURNS_FORMAT, run: MERGE }); Object.assign(index.jobs[0], { job: 'job1', plan_run: plan, workbook_sha256: workbook, ended: 'done' });
    await writeFile(join('returns-1', 'index.json'), JSON.stringify(index));
    // Both analyses name the conflict. Only the first gives the test case as the cause.
    for (const [row, attribution] of [[b, 'author_input'], [c, 'producer_error']] as const) await writeFile(join('notes', `${row.plan.index}.json`), JSON.stringify({ round: 1, cases: { [row.autoid]: { round: 1, judged: '合成', remedy: '合成', attribution: row === b && unsupported !== undefined ? unsupported : attribution, ...(unsupported === undefined ? {} : { evidence: refusal }), author_conflict: { author, manual: invented ?? (of === spec ? line : manual), reference: of } } } }));
    await writeFile('scope.md', `# User verbatim scope (recorded by main session)\n${card.replace('<case>', b.autoid)}\n`);
    answers = {
      [`/run-export/${plan}/run`]: JSON.stringify({ schema: 'run-export@1', run: { run: plan, root, items: state.cases.map((row) => ({ fields: { autoid: row.autoid, title: '合成', steps: [{ text: author, expected: ['合成'] }] } })) } }),
      [`/run-export/${plan}/knowledge`]: [{ schema: 'run-knowledge@1', run: plan, root, nodes: 1 }, { path: '/manual/interval', entries: [{ reference, statement: manual }] }].map((row) => JSON.stringify(row)).join('\n'),
      [`/run-export/${MERGE}/jobs`]: JSON.stringify({ schema: 'run-jobs@1', run: MERGE, jobs: [{ job: 'job1', verification_run: MERGE, plan_run: plan, items: [b.autoid, c.autoid], sha256: workbook, frozen: false, outcome: 'effective', ended: 'done', rows: [b, c].map((row) => ({ item: row.autoid, verdict: 'fail', evidence: { log: `src:${source}` } })) }] }),
      [`/run-export/${MERGE}/sources/${source}`]: log,
      [`/run-export/${recompose}/run`]: JSON.stringify({ schema: 'run-export@1', run: { run: recompose, sources: [{ slot: 'evidence', reference: spec }] } }), [`/run-export/${recompose}/sources/${spec.slice(4)}`]: line,
    };
    if (before !== undefined) { mkdirSync('notes-0'); writeFileSync(join('notes-0', '01.json'), JSON.stringify({ round: 1, cases: { [b.autoid]: { round: 1, judged: '合成', remedy: '合成', attribution: 'author_input', author_conflict: { author: before, manual: line, reference: spec } } } })); }
    const open = { ...OPENED, plan_run: plan }, g = { ...gates(used.run), hub: `http://127.0.0.1:${(hub.address() as { port: number }).port}/mcp` };
    b.device_rounds = rounds; state.recompose_run = recompose;
    if (spent) Object.assign(b, { stage: 'excluded', excluded: '合成：轮次用完', gave_up: '合成：轮次用完' });
    if (before !== undefined) { b.prior = [{ plans: 'plans-0', returns: 'returns-0', notes: 'notes-0' }]; await writeFile(join('notes', '01.json'), readFileSync(join('notes', '01.json'), 'utf8').replaceAll('"round":1', '"round":2')); }
    const step = by === 'renew' ? await renew(state, open, {}, g) : await rework(state, open, 'returns-1', 'notes', g);
    return { stages: state.cases.map((row) => [row.stage, row.excluded]), left: flagOf(openCalls(used.calls)[0]!, '--exclude'), step, b };
  };
  const waits = await settled('## Global\nUser decision: compile all cases', { of: spec, rounds: 1, before: author });
  assert.deepEqual([waits.stages, waits.left], [[['ready', undefined], ['excluded', CLOSING.author_conflict], ['writing', undefined]], waits.b.autoid]);
  assert.deepEqual(cameOf(waits.step).conflicts, someOf(1));
  const ruled = await settled('## Case <case>\nUser decision: test it as the author wrote it', { of: spec, rounds: 1, before: author });
  assert.deepEqual([ruled.stages.map(([stage]) => stage), ruled.left], [['ready', 'writing', 'writing'], undefined]);
  // The manual is a reference, and the test case decides (decision 254): nobody has to rule on such a conflict while the case has rounds, however many analyses name it.
  const free = await settled('## Global\nUser decision: compile all cases', { rounds: 1, before: author });
  assert.deepEqual([free.stages.map(([stage]) => stage), free.left], [['ready', 'writing', 'writing'], undefined]);
  const last = await settled('## Global\nUser decision: compile all cases', { by: 'rework', rounds: 2 });
  assert.deepEqual([last.stages[1], last.b.gave_up], [['excluded', CLOSING.author_conflict], undefined], 'in its last round too, a case with a conflict waits for the ruling: it has not just run out of rounds');
  // What the manual says is not supported, and the device says so too, ends the case after its first run: nobody has to rule on it. Not where the analysis lays the failure on the plan.
  for (const by of ['rework', 'renew'] as const) for (const [cause, stage] of [['author_input', 'excluded'], ['target_side', 'excluded'], ['producer_error', 'writing']] as const) {
    const one = await settled('## Global\nUser decision: compile all cases', { by, unsupported: cause });
    assert.deepEqual([one.b.stage, one.b.excluded], [stage, stage === 'excluded' ? CLOSING.unsupported : undefined], `${by} ${cause}`);
    if (by === 'rework' && stage === 'excluded') assert.match(one.step.message, /1 条设备不支持，手册或规格书也这样写明，不再重新编写（01）/);
  }
  // So does a renewal with a case whose rounds an earlier pack used up on it. A sentence that stands nowhere in the manual ends nothing: the case gets its new rounds.
  const known = await settled('## Global\nUser decision: compile all cases', { unsupported: 'target_side', rounds: 3, spent: true });
  assert.deepEqual([known.b.stage, known.b.excluded, known.b.gave_up, known.left], ['excluded', CLOSING.unsupported, undefined, known.b.autoid]);
  assert.deepEqual(cameOf(known.step).unsupported, someOf(1));
  const invented = await settled('## Global\nUser decision: compile all cases', { unsupported: 'target_side', rounds: 3, spent: true, invented: '目前不支持大于 30 的间隔' });
  assert.deepEqual([invented.b.stage, invented.left], ['writing', undefined]);
  // A line of a specification takes no round from a case on the word of one analysis, and one of the manual on that of none.
  for (const [given, stage] of [[{ rounds: 0 }, 'writing'], [{ rounds: 1, before: '另一句原话' }, 'writing'], [{ rounds: 1, before: author }, 'excluded'], [{ rounds: 2 }, 'excluded'], [{ of: reference, rounds: 1, before: author }, 'writing']] as const) {
    const one = await settled('## Global\nUser decision: compile all cases', { by: 'rework', of: spec, ...given });
    assert.deepEqual([one.b.stage, one.b.excluded], [stage, stage === 'excluded' ? CLOSING.author_conflict : undefined], JSON.stringify(given));
  }
});

test('a compile that goes on under a new pack takes the executor\'s documents as they are registered now, on the booking it has', async () => {
  let head = OTHER_BED_DOCS;
  const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })), { bookingDocuments: () => head });
  head = BED_DOCS;
  await renew(state, { ...OPENED, version: 'v1' }, {}, gates(t.run));
  const openArgs = openCalls(t.calls).at(-1)!, recorded = JSON.parse(readFileSync(state.open!, 'utf8'));
  assert.deepEqual([flagOf(openArgs, '--booking'), flagOf(openArgs, '--version'), flagOf(openArgs, '--contract')], [OPENED.booking, 'v1', undefined]);
  assert.deepEqual([recorded.contract, recorded.profile], [BED_DOCS.contract, BED_DOCS.profile], 'the ones it was opened with are of an executor that may have been replaced');
});

test('a compile that stopped before the rework of the round that is back sends no failed plan again, and knows which ones have passed', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'none' }]);
  await writeFile(join('notes', '01.json'), JSON.stringify({ cases: { [state.cases[1]!.autoid]: { judged: 'x', remedy: 'y', attribution: 'producer_error' } } }));
  const step = await renew(state, OPENED, {}, gates(t.run));
  assert.deepEqual(state.cases.map((c) => [c.stage, c.device_passed]), [['ready', true], ['writing', undefined], ['ready', undefined]], 'one that came to no verdict is run again');
  assert.deepEqual(state.cases[1]!.prior!.at(-1), { plans: join('renew-1', 'prior-plans'), returns: 'returns-1', notes: 'notes', attribution: 'producer_error' });
  assert.deepEqual([cameOf(step).carried, cameOf(step).to_write, cameOf(step).rewritten], [2, 1, 1]);
  const task = t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write'))!.args;
  assert.match(flagOf(task, '--note')!, /did not pass its last run, and is written again under a newer version/);
});

test('under a new pack a pass that the tools of that pack could not read again is carried as one that has passed, and its case does not go back to a writer', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'inconc', runner_verdict: 'pass', missing_fact: '原始期望尚未核实' }, { item: c, verdict: 'fail' }]);
  const file = join('returns-1', 'index.json');
  await writeFile(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), pass_review: { markers: 4, read: 0, downgraded: 1, wordless: 0, unread: ['合成：没有重读通过结论'] } }));
  await renew(state, OPENED, {}, gates(t.run));
  assert.deepEqual(state.cases.map((c) => [c.stage, c.device_passed]), [['ready', true], ['ready', true], ['writing', undefined]]);
});

// Of the 75 cases of a compile 49 had passed when it went on under a newer pack on 2026-12-24, and the first round ran all of them again.
test('what passed on this build before a renewal does not run in the next round: it is left out once every audit is over, and the run for delivery has all of it again', async () => {
  const openNow = (state: PipelineState) => JSON.parse(readFileSync(state.open!, 'utf8')) as Record<string, unknown>, misread = '2026-12-16 12:00:00 host1 executes command: ls /tmp/first\n2026-12-16 12:00:00 host1 executes command: cat /tmp/second\n2026-12-16 12:00:00 #### Success Num 1: successed to find A in : \n2026-12-16 12:00:00 ls /tmp/first\n2026-12-16 12:00:00 A';
  const { state, t } = await afterDevice(([a, b, c, d]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'pass' }, { item: c, verdict: 'fail' }, { item: d, verdict: 'pass', log: 'd.txt' }], { count: 4 }), [a, b, c, d] = state.cases as [CaseState, CaseState, CaseState, CaseState];
  await writeFile('open-compile.json', JSON.stringify(OPENED)); await writeFile(join('returns-1', 'd.txt'), misread);
  const step = await renew(state, OPENED, {}, gates(t.run));
  assert.equal(cameOf(step).passed_before, 2);
  assert.deepEqual([a, b, c, d].map((row) => [row.stage, row.passed_before]), [['ready', 'returns-1'], ['ready', 'returns-1'], ['writing', undefined], ['ready', undefined]], 'the checks of the last one were given the reply of another command');

  for (const file of ['plan', 'ready']) await writeFile(join('cases', c.k, file, `${c.k}.json`), '{"plan":"written anew"}');
  Object.assign(c, { stage: 'ready' }); delete c.action; delete c.ready_sha256;
  const out = await reopen(state, openNow(state), undefined, gates(t.run));
  assert.match(out.message, /继续编译以前测试执行正确、自动化用例没有改的 2 条这一轮不执行，交付时整份验证/);
  assert.equal(flagOf(openCalls(t.calls).at(-1)!, '--exclude'), [a, b].map((row) => row.autoid).join(','));
  assert.deepEqual([a, b, c, d].map((row) => row.passed_in), ['returns-1', 'returns-1', undefined, undefined]);

  // The others pass: the workbook that is delivered holds all four, and none of it counts as verified before.
  const back = join(dirname(state.plan_dir), 'returns-1');
  await returned(back, [c, d].map((row) => ({ item: row.autoid, verdict: 'pass' })));
  const volume = await rework(state, openNow(state), back, undefined, gates(t.run));
  assert.match(volume.message, /^第 1 次交付用的测试执行/);
  assert.deepEqual([state.volume, state.cases.map((row) => [row.passed_in, row.passed_before])], [{ n: 1 }, [[undefined, undefined], [undefined, undefined], [undefined, undefined], [undefined, undefined]]]);
});

test('where everything had passed before a renewal, the run for delivery is the next one', async () => {
  const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })));
  await writeFile('open-compile.json', JSON.stringify(OPENED));
  await renew(state, OPENED, {}, gates(t.run));
  assert.ok(state.cases.every((c) => c.stage === 'ready' && c.passed_before === 'returns-1'));
  const step = await reopen(state, JSON.parse(readFileSync(state.open!, 'utf8')) as Record<string, unknown>, undefined, gates(t.run));
  assert.match(step.message, /^第 1 次交付用的测试执行/);
  assert.deepEqual([state.volume, state.cases.some((c) => c.passed_in !== undefined || c.passed_before !== undefined)], [{ n: 1 }, false]);
});

// Until 3.43.0 the pass of a case was noted only where another case had failed in the same round. A compile that such a pack left during its run for the delivery lost the passes of its last round, and ran those cases once more.
test('a renewal during the run for delivery finds in the returns what had passed, as long as the plan is the one that ran there', async () => {
  const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' }))), changed = state.cases[2]!, openNow = () => JSON.parse(readFileSync(state.open!, 'utf8')) as Record<string, unknown>;
  await writeFile('open-compile.json', JSON.stringify(OPENED)); await mkdir('plans-1');
  const plan = (c: CaseState, line: string) => JSON.stringify({ item: c.plan.item, slots: { plan: [{ data: { bucket: line } }] } });
  for (const c of state.cases) await writeFile(join('plans-1', c.k + '.json'), plan(c, 'as it ran'));
  await renew(state, OPENED, {}, gates(t.run));
  await reopen(state, openNow(), undefined, gates(t.run));
  assert.deepEqual([state.volume, state.plan_dir], [{ n: 1 }, join('deliver-1', 'plan-run')]);
  for (const c of state.cases) { delete c.device_passed; await writeFile(join('cases', c.k, 'ready', c.k + '.json'), plan(c, c === changed ? 'written anew since' : 'as it ran')); }
  await renew(state, openNow(), {}, gates(t.run));
  assert.deepEqual(state.cases.map((c) => [c.stage, c.device_passed, c.passed_before]), [['ready', true, 'returns-1'], ['ready', true, 'returns-1'], ['ready', undefined, undefined]]);
});

// In a rehearsal on the folder of 156 cases a second renewal gave all 110 plans that had passed and waited for their audit to writers: they named the record of the first, and had its first step.
// The second time the auditor of the one that was handed in never answered, and the case waits.
for (const waits of [false, true]) test(`a second renewal carries the plans whose audit was not over, and judges one that was handed in instead of having it written again${waits ? ', also where its auditor never answered' : ''}`, async () => {
  const plan = (note: string, more = {}) => JSON.stringify({ plan_run: 'run_x', slots: { plan: [{ data: { bucket: note, ...more } }] } });
  const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })));
  await rm('returns-1', { recursive: true });
  for (const c of state.cases) { c.stage = 'auditing'; c.device_passed = c.k === '00'; delete c.ready_sha256; }
  if (waits) Object.assign(state.cases[1]!, { stage: 'excluded', stop_kind: 'audit_unanswered', stopped: '审计 01 的子代理没有交回结果', excluded: '合成说明' });
  for (const k of ['00', '01', '02']) await writeFile(join('cases', k, 'ready', `${k}.json`), plan(`${k} as it ran`));
  await writeFile(join('cases', '00', 'plan', '00.json'), plan('00 as it ran', { recomposition: { receipt: 'rec:new' } }));  // carried and bound to the record of now, its audit is not over
  await writeFile(join('cases', '01', 'plan', '01.json'), plan('01 written anew'));                             // handed in, with the draft kept beside it
  await mkdir(join('cases', '01', 'source'), { recursive: true }); await writeFile(join('cases', '01', 'source', '01.json'), JSON.stringify({ schema: 'plan-ir@1', handling: 'handled', steps: [] }));
  await writeFile(join('cases', '02', 'plan', '02.json'), plan('02 written anew'));                             // handed in, and no draft to judge
  await renew(state, OPENED, {}, gates(t.run));
  assert.deepEqual([state.cases[0]!.stage, state.cases[0]!.device_passed], ['ready', true]);
  const written = t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write')).map((call) => flagOf(call.args, '--case'));
  assert.deepEqual(written, [state.cases[2]!.autoid]);
  assert.ok(t.calls.some((call) => call.tool === 'case-compile/check-plan.ts' && flagOf(call.args, '--file') === join('cases', '01', 'plan', '01.json')));
  assert.equal(state.cases[1]!.device_passed, undefined, 'a plan written anew has not passed');
  assert.deepEqual([state.cases[1]!.excluded, state.cases[1]!.stop_kind], [undefined, undefined]);
  const carry = t.calls.find((call) => call.tool === 'case-compile/carry-plans.ts')!.args;
  assert.match(readFileSync(join(flagOf(carry, '--source-plans')!, '00.json'), 'utf8'), /rec:new/, 'the plan its audit read');

  // Taken along before any device run, a plan has not passed, and no writer has had it either.
  Object.assign(state.cases[2]!, { stage: 'auditing', taken_along: true });
  const before = t.calls.length;
  await renew(state, JSON.parse(readFileSync(state.open!, 'utf8')) as Record<string, unknown>, {}, gates(t.run));
  assert.deepEqual(t.calls.slice(before).filter((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write')).map((call) => flagOf(call.args, '--case')).filter((id) => id === state.cases[2]!.autoid), []);
});

test('a draft that names a tool of the pack before gets its text back, and the rounds without an analysis keep their place in the list', async () => {
  const text = "print('peer')\n", path = '/tmp/900001_peer.py', packed = gzipSync(text).toString('base64'), half = Math.ceil(packed.length / 2);
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]);
  const lines = [`printf %s ${packed.slice(0, half)} >${path}.b64`, `printf %s ${packed.slice(half)} >>${path}.b64 && base64 -d <${path}.b64 | gzip -d >${path} && rm -f ${path}.b64 && python3 -m py_compile ${path}`];
  const file = join('cases', '01', 'plan', '01.json'), lowered = JSON.stringify({ slots: { plan: [{ data: { steps: lines.map((line) => ({ args: [line] })) } }] } });
  const draft = (named: string) => JSON.stringify({ schema: 'plan-ir@1', handling: 'handled', steps: [{ args: [], file: { path: named, tool: 'peer' } }] });
  await mkdir(join('cases', '01', 'source'), { recursive: true });
  for (const file of ['ready', 'plan']) await writeFile(join('cases', '01', file, '01.json'), lowered);
  await writeFile(join('cases', '01', 'source', '01.json'), draft(path));
  state.cases[1]!.prior = [{ plans: 'plans-0', returns: 'returns-0' }];
  await rework(state, OPENED, 'returns-1', 'notes', gates(t.run));
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).steps, [{ args: [], file: { path, content: text } }]);
  const task = t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write'))!.args;
  assert.equal(flagOf(task, '--given'), `${path} in your plan was a tool of an earlier version of this pack, and the step may stay as it is. The lines of the file with add_argument give its options`);
  assert.equal(state.cases[1]!.old_tools, undefined, 'the writer is told once');
  assert.equal(flagOf(task, '--prior-notes'), '-,notes');
  // A rework of the pack before may have put the draft in place already: it is changed there, and it is still what ran.
  await writeFile(file, draft(path)); Object.assign(state.cases[1]!, { stage: 'writing', ran_sha256: createHash('sha256').update(draft(path)).digest('hex') });
  await renew(state, { ...OPENED, plan_run: state.plan_run }, {}, gates(t.run));
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).steps, [{ args: [], file: { path, content: text } }]);
  assert.ok(isPlan(state.cases[1]!.ran_sha256, readFileSync(file)));
  // A draft whose tool the plan does not hold is not given back: the writer keeps the plan as it was sent, which the checks can read.
  await writeFile(join('cases', '01', 'source', '01.json'), draft('/tmp/900001_other.py'));
  await writeFile(file, lowered); state.cases[1]!.stage = 'writing';
  await renew(state, { ...OPENED, plan_run: state.plan_run }, {}, gates(t.run));
  assert.equal(readFileSync(file, 'utf8'), lowered);
  // Another case of the compile was sent the same tool: its text is known, whatever name the draft gives the file.
  await mkdir(join('cases', '02', 'source'), { recursive: true });
  await writeFile(join('cases', '02', 'ready', '02.json'), lowered); await writeFile(join('cases', '02', 'source', '02.json'), draft(path)); for (const c of state.cases.slice(1)) c.stage = 'writing';
  await renew(state, { ...OPENED, plan_run: state.plan_run }, {}, gates(t.run));
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).steps, [{ args: [], file: { path: '/tmp/900001_other.py', content: text } }]);
});

// A test host names no build, so the Hub never says of a booking with hosts that its devices are the same as they were. A compile that had been opened after an installation stopped at each launch after its first for that (matrix row 584).
test('the devices of a compile are the same where each one under test was read and has the build it had: a test host that was not read is told, and only a device under test that was not read is unknown', async (t) => {
  await world(1);
  await writeFile('pipeline.json', JSON.stringify(await initState('recompose-run', 'plan-run', { ...OPENED }, 'synthetic-model'))); await writeFile('open-compile.json', JSON.stringify(OPENED));
  await mkdir(join('plan-run', 'sources'), { recursive: true }); await writeFile(join('plan-run', 'sources', 'profile.json'), JSON.stringify({ bed: 'bed-a' }));
  const inventory = join('plan-run', 'sources', 'inventory.json'), same = { changed: false }, off = 'bed-a/client0 这次没能连上设备（原因在管理员记录里）', gone = off.replace('client0', 'dut1');
  const row = (name: string, build: string | null = null) => ({ label: 'bed-a/' + name, build, base: null }), under = [row('dut0', 'Build_A'), row('dut1', 'Build_A')];
  let devices: Record<string, unknown> = {};
  t.mock.method(globalThis, 'fetch', async (url: string | URL) => {
    const run = String(url).split('/').at(-2)!, body = JSON.stringify({ schema: 'run-inputs@1', run, pack: same, knowledge: same, sources: [], devices: run === OPENED.plan_run ? { sealed: 'Build_A', changed: null, ...devices } : null });
    return new Response(body, { status: 200, headers: { 'content-digest': `sha-256=:${createHash('sha256').update(body).digest('base64')}:` } });
  });
  const ask = async (now: object[], more: object = {}): Promise<unknown> => { devices = { now, ...more }; return compileInputs({ statePath: 'pipeline.json', openPath: 'open-compile.json', hub: 'http://127.0.0.1:9/mcp', token: 'synthetic-token-1234' }); };
  const answer = (unknown: object[], notes?: string[]) => ({ schema: 'compile-inputs@1', changed: [], unknown, ...(notes ? { notes } : {}) }), run = OPENED.plan_run;
  // Which devices are under test is said by the inventory the plan run is bound to. Without it nothing is taken for the same.
  assert.deepEqual(await ask([...under, row('client0')]), answer([{ run, what: 'devices' }]));
  await writeFile(inventory, JSON.stringify(MANIFEST_DOC));
  assert.deepEqual(await ask([...under, row('client0')]), answer([]));
  assert.deepEqual(await ask(under, { reason: off }), answer([], [`测试主机没有都读到：${off}`]));
  assert.deepEqual(await ask([under[0]!, row('client0')], { reason: gone }), answer([{ run, what: 'devices', reason: gone }]));
  assert.deepEqual(await ask([under[0]!, row('dut1'), row('client0')]), answer([{ run, what: 'devices' }]));
  assert.deepEqual(await ask([under[0]!, row('dut1', 'Build_B')], { changed: true, reason: off }), { schema: 'compile-inputs@1', changed: [{ run, what: 'devices' }], unknown: [] });
});

// Matrix row 614. Of a named document the Hub tells a member nothing but in a run: what is registered for the devices now is asked under the booking.
test('a start is told which documents of the devices have a newer revision than its round is bound to; not where the pack is new, which takes them up itself, and not where the Hub does not say', async (t) => {
  await world(1);
  const at = (slot: string, n: string) => `doc:doc:synthetic-${slot}@${n.repeat(64)}`, open = { ...OPENED, contract: at('contract', '1'), profile: at('profile', '1'), inventory: at('inventory', '1') };
  await writeFile('pipeline.json', JSON.stringify({ ...await initState('recompose-run', 'plan-run', open, 'synthetic-model'), open: 'open-compile.json' })); await writeFile('open-compile.json', JSON.stringify(open));
  let packChanged = false, inputs: object | null = { contract: at('contract', '1'), profile: at('profile', '1') };
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string | URL, init?: { body?: unknown }) => {
    const mcp = String(url).endsWith('/mcp'), call = mcp ? JSON.parse(String(init?.body)) as { id: unknown; params: { name: string; arguments: unknown } } : null;
    if (call) { asked.push(call.params.name + ' ' + JSON.stringify(call.params.arguments)); if (inputs === null) return new Response('{}', { status: 500 }); }
    const run = String(url).split('/').at(-2)!, body = JSON.stringify(call ? { jsonrpc: '2.0', id: call.id, result: { content: [{ type: 'text', text: '合成答复' }], structuredContent: { call_result: 'ok', booking_documents: [{ manifest: open.inventory, inputs }] }, isError: false } }
      : { schema: 'run-inputs@1', run, pack: { changed: packChanged }, knowledge: { changed: false }, sources: ['contract', 'profile', 'inventory'].map((slot) => ({ slot, changed: null })), devices: null });
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json', 'content-digest': `sha-256=:${createHash('sha256').update(body).digest('base64')}:` } });
  });
  const ask = () => compileInputs({ statePath: 'pipeline.json', openPath: 'open-compile.json', hub: 'http://127.0.0.1:9/mcp', token: 'synthetic-token-1234' });
  assert.deepEqual(await ask(), { schema: 'compile-inputs@1', changed: [], unknown: [] });
  assert.deepEqual(asked, ['list_task_packs ' + JSON.stringify({ booking: { run: OPENED.booking, workflow: 'case-compile' } })]);
  inputs = { contract: at('contract', '2'), profile: at('profile', '1') };
  assert.deepEqual((await ask()).documents, [{ slot: 'contract', document: at('contract', '2') }]);
  packChanged = true; asked.length = 0;
  assert.deepEqual([(await ask()).documents, asked], [undefined, []]);
  packChanged = false; inputs = null;
  assert.deepEqual(await ask(), { schema: 'compile-inputs@1', changed: [], unknown: [] });
});

const REC2 = 'run_01recomposerecompose01', REC3 = 'run_01recomposerecompose03', PLAN3 = 'run_01planplanplanplanplan03', PLAN4 = 'run_01planplanplanplanplan04', LATE2 = 'run_01latelatelatelatelate02', BATCH2 = 'run_01recomposerecompose02';
const entryAt = (letter: string, path: string, n: number) => `tree:${letter.repeat(64)}/${path}@${String(n).padStart(64, '0')}`;
const wordOf = (n: number) => `rec:${String(n).repeat(64)}`;
/**
 * Five finished cases of a compile whose manuals are published again, each time under another tree. The second case and the plan of the fifth quote a text that is another one
 * now; the third did not pass its last run; the fourth is alone in the second batch, and the Hub refuses its record. `submits` answers a hand-in in place of the Hub.
 */
async function republished(submits: (items: string[]) => ToolRun | undefined = () => undefined) {
  const pool: Record<string, number> = { a: 1, b: 11, c: 21 }, at = entryAt;
  const nodes = (run: string, letter: string, limit: number) => [{ schema: 'run-knowledge@1', run, root: letter.repeat(64) }, ...([['commands/pool', pool[letter]!, 'pool <name>'], ['manual/limits', limit, `at most ${limit} members`]] as const).map(([path, n, statement]) => ({ path: `/${path}`, entries: [{ kind: 'definition', statement, reference: at(letter, path, n) }] }))].map((row) => JSON.stringify(row)).join('\n');
  await world(5);
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, judge: 'model' }, 'synthetic-model'), cases = state.cases as [CaseState, CaseState, CaseState, CaseState, CaseState], [a, b, c, d, e] = cases;
  const knowledge = async (dir: string, run: string, letter: string, limit: number) => { await mkdir(join(dir, 'knowledge'), { recursive: true }); await writeFile(join(dir, 'knowledge', 'nodes.jsonl'), nodes(run, letter, limit)); await writeFile(join(dir, 'run.json'), JSON.stringify({ run, root: letter.repeat(64) })); };
  await knowledge('recompose-run', OPEN.recompose_run, 'a', 8); await knowledge('plan-run', OPEN.plan_run, 'a', 8);
  await mkdir('records-accepted');
  for (const row of state.cases) {
    row.stage = 'ready'; row.attempts = { recompose: 1, write: 1 }; row.record_accepted = true;
    await writeFile(join('records-accepted', `${row.k}.json`), JSON.stringify({ item: row.recompose.item, sources: [at('a', 'commands/pool', 1), ...(row === b ? [at('a', 'manual/limits', 8)] : [])] }));
    for (const part of ['ready', 'plan']) { await mkdir(join('cases', row.k, part), { recursive: true }); await writeFile(join('cases', row.k, part, `${row.k}.json`), JSON.stringify({ item: row.plan.item, handling: 'handled', slots: { plan: [{ data: { bucket: row.k, quote: { reference: row === e ? at('a', 'manual/limits', 8) : at('a', 'commands/pool', 1) }, recomposition: { receipt: wordOf(1), record_sha256: 'old', case_id: row.autoid }, criteria: [{ scope_root: 'a'.repeat(64) }], fidelity: { steps: [] } } }] } })); }
  }
  await mkdir('returns-1'); await mkdir('notes'); await writeFile(join('notes', '02.json'), '{}');
  await writeFile(join('returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: [[a, 'pass'], [b, 'pass'], [c, 'fail'], [d, 'pass'], [e, 'pass']].map(([row, verdict]) => ({ item: (row as CaseState).autoid, verdict })) }] }));
  const open = { ...OPENED, judge: 'model', spec: ['manual:file:合成规格.md'] }, handed: string[][] = [];
  await writeFile('open-compile.json', JSON.stringify(open));
  let opens = 0;
  const t = tools(async (tool, args) => {
    const of = (name: string) => flagOf(args, name)!;
    if (tool === 'open-compile.ts') {
      const { spec: _first, ...rest } = open, evidence = flagOf(args, '--evidence'), n = opens++;
      mkdirSync(dirname(of('--out')), { recursive: true });
      writeFileSync(of('--out'), JSON.stringify({ ...rest, recompose_run: flagOf(args, '--recompose-run') ?? [REC2, REC3][n], recompose_record: wordOf(2), plan_run: [NEXT_PLAN, PLAN3, PLAN4][n], ...(evidence ? { spec: JSON.parse(evidence) } : {}), batches: [{ batch: 1, total: 2, cases: [a, b, c, e].map((row) => row.autoid) }, { batch: 2, total: 2, cases: [d.autoid] }] }));
      return ok();
    }
    if (tool === 'download-run.ts') {
      const out = of('--out'), recomposition = out.endsWith('recompose-run'); mkdirSync(join(out, 'items'), { recursive: true });
      for (const [n, row] of state.cases.entries()) writeFileSync(join(out, 'items', `${recomposition ? `1${n}` : row.k}.json`), JSON.stringify({ id: recomposition ? row.recompose.item : row.plan.item, fields: { autoid: row.autoid } }));
      await knowledge(out, of('--run'), 'abc'[opens] ?? 'c', 16); return ok();
    }
    if (tool === 'open-batch.ts') { await writeBatchRuns(of('--open'), new Map([[2, { plan_run: NEXT_PLAN, recompose_run: BATCH2, recompose_record: wordOf(3), late_run: LATE2 }]])); return ok(); }
    if (tool === 'submit-records.ts') {
      const items = readdirSync(of('--records')).filter((name) => name.endsWith('.json')).map((name) => JSON.parse(readFileSync(join(of('--records'), name), 'utf8')).item as string); handed.push([of('--run'), ...items]);
      return submits(items) ?? ok(`合成答复\n供模型引用\n${JSON.stringify({ call_result: 'ok', acceptance: 'accepted', result: { partitions: { accepted: items.map((item) => ({ item, requirements: [{ requirement: 'record', status: item === d.recompose.item ? 'unsatisfied' : 'satisfied', claims: item === d.recompose.item ? [{ statement: { text: '合成：缺前置', verdict: 'fail' } }] : [] }] })) } } })}`);
    }
    return undefined;
  });
  const run: RunTool = async (skill, tool, args, stdin) => {
    if (tool !== 'refresh-late.ts') return t.run(skill, tool, args, stdin);
    t.calls.push({ tool: `${skill}/${tool}`, args });
    const dir = flagOf(args, '--dir')!, seen = [a, c, e]; mkdirSync(join(dir, 'briefs'), { recursive: true });
    for (const row of seen) writeFileSync(join(dir, 'briefs', `${row.k}.md`), '合成简报');
    writeFileSync(join(dir, 'late.json'), JSON.stringify({ schema: 'run-late@1', run: flagOf(args, '--run'), resolved_at: '2026-01-01T00:00:00Z', late: { inputs: [], refresh: null }, items: seen.map((row) => ({ id: row.plan.item, late: { recomposition: { receipt: wordOf(4), record_sha256: 'new' } } })) }));
    return ok();
  };
  const clock = { now: 400 }, g: Gates = { ...gates(run), now: () => clock.now, until: 500 };
  const note = (role: string, row: CaseState) => flagOf(t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts' && flagOf(call.args, '--role') === role && flagOf(call.args, '--case') === row.autoid)!.args, '--note')!;
  return { state, cases, open, handed, calls: t.calls, g, clock, note };
}
const planOf = (c: CaseState) => JSON.parse(readFileSync(join('cases', c.k, 'plan', `${c.plan.index}.json`), 'utf8')).slots.plan[0].data;

test('manuals published again: a record whose texts stand is handed in again without a model and its plan goes on as it is, the others are made again, and a command leaves what it has no time for to the next', async () => {
  // The time of the command is over with its first hand-in.
  const w: Awaited<ReturnType<typeof republished>> = await republished(() => { if (w.handed.length === 1) w.clock.now = 1000; return undefined; });
  const { state, cases: [a, b, c, d, e], open, handed, calls, g, clock, note } = w;
  const step = await renew(state, open, { recompose: true }, g);
  const opening = openCalls(calls).at(-1)!;
  assert.deepEqual([flagOf(opening, '--recompose-run'), flagOf(opening, '--evidence')], [undefined, JSON.stringify(open.spec)], 'both runs are opened anew, on the specification files that were bound');
  assert.deepEqual([state.recompose_run, state.records_dir, state.recompose_history], [REC2, join('renew-1', 'records'), [{ run: OPEN.recompose_run, dir: 'recompose-run', records: 'records' }]]);
  assert.deepEqual(JSON.parse(readFileSync(join('renew-1', 'records', '10.json'), 'utf8')).sources, [entryAt('b', 'commands/pool', 11)], 'handed in under the tree that is read now, and the index of the new run');
  // The time of the command was over after the first batch. The second one is checked and waits.
  assert.deepEqual(handed, [[REC2, a.recompose.item, c.recompose.item, e.recompose.item]]);
  assert.deepEqual(state.cases.map((row) => [row.stage, row.after_record?.plan]), [['accepted', 'ready'], ['queued', 'ready'], ['accepted', undefined], ['recomposing', 'ready'], ['accepted', undefined]]);
  assert.match(b.carry!, /It is in place as it was: .*\. The manual text behind these references is not the same any more: manual\/limits$/);
  assert.deepEqual([step.actions, step.running, step.queued, step.all_done, step.to_check], [[], [], 5, false, 4]);
  assert.deepEqual([cameOf(step).recompose, cameOf(step).taken, cameOf(step).plans, cameOf(step).recomposed_again], [true, 4, 2, 1]);

  clock.now = 400;
  const went = await resume(state, g);
  assert.deepEqual(handed.at(-1), [BATCH2, d.recompose.item]);
  assert.deepEqual([a.stage, went.actions.map((action) => action.label).sort()], ['ready', ['编写 02', '编写 04', '重组 01', '重组 03']], JSON.stringify(state.cases.map((row) => [row.stage, row.stopped, row.carry])));
  const plan = planOf(a);
  assert.deepEqual([plan.quote.reference, plan.criteria, plan.recomposition.record_sha256, plan.fidelity], [entryAt('b', 'commands/pool', 11), [{ scope_root: 'b'.repeat(64) }], 'new', undefined], 'the plan names the tree and the record as the Hub has them now, and is audited again');
  assert.match(note('recompose', d), /Hub check failed: .*合成：缺前置/);
  assert.match(note('write', c), /did not pass its last run/);
  assert.match(note('write', e), /not the same any more: manual\/limits\. Your plan rests on them/);
  // The record of the second is made again and accepted. Its plan cites nothing that changed: it is judged as it is, and no writer is asked.
  assert.deepEqual([b.after_record, d.after_record], [{ plan: 'ready', passed: true }, { plan: 'ready', passed: true }]);
  const made = await next(state, '重组 01', g);
  assert.deepEqual([b.stage, b.after_record, b.device_passed, made.actions.map((action) => action.label).includes('编写 01')], ['ready', undefined, true, false], JSON.stringify([b, made]).slice(0, 900));
  // What was accepted before need not have what a page of the recomposition has asked for since. What a recomposer has written now does.
  assert.deepEqual(calls.filter((call) => call.tool === 'recompose/check-record.ts').map((call) => [flagOf(call.args, '--file')!.slice(-7), flagOf(call.args, '--new')]), [...[a, c, d, e].map((row) => [`${row.recompose.index}.json`, undefined]), [`${b.recompose.index}.json`, 'yes']]);

  // Set aside later, the records from before the renewal go along with the rest.
  await writeFile('pipeline.json', JSON.stringify(state));
  const aside = await setAside({ state: 'pipeline.json', open: 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run' });
  assert.deepEqual(['records', 'records-accepted', 'renew-1', 'recompose-run'].map((name) => aside.moved.includes(name)), [true, true, true, true]);
});

test('what was not read of the test hosts when a renewal opened its run is told beside its answer', async () => {
  const { state, g } = await republished(), off = 'bed-a/client0 这次没能连上设备（原因在管理员记录里）';
  await writeFile('pipeline.json', JSON.stringify(state));
  // The opening tool keeps it in the record that it writes.
  const run: RunTool = async (skill, tool, args, stdin) => { const ran = await g.run(skill, tool, args, stdin), out = flagOf(args, '--out')!; if (tool === 'open-compile.ts') writeFileSync(out, JSON.stringify({ ...JSON.parse(readFileSync(out, 'utf8')), builds_unread: off })); return ran; };
  const renewed = await runPipe(['renew', '--state', 'pipeline.json', '--open', 'open-compile.json', '--recompose', 'yes', '--hub', 'http://127.0.0.1:9/mcp'], ['synthetic-token-1234'], run);
  assert.deepEqual([renewed.code, JSON.parse(renewed.out || '{}').notes], [0, [`测试主机没有都读到：${off}`]], renewed.err);
});

test('beside the subagents that are at work resume goes on with what was taken along, some of it in each command, and leaves their cases alone; the command that takes the result of one of them leaves it what was taken along', async () => {
  const { state, cases: [a, b, c, d, e], open, handed, g, clock } = await republished();
  // The time of each command is over before its first hand-in.
  clock.now = 1000;
  const renewed = await renew(state, open, { recompose: true }, g);
  assert.deepEqual([handed, renewed.to_check, renewed.actions], [[], 4, []], 'the record of the second case is made again, and needs a subagent');
  const first = await resume(state, g);
  assert.deepEqual([handed, first.actions.map((action) => action.label), a.stage, first.to_check], [[[REC2, a.recompose.item, c.recompose.item, e.recompose.item]], ['重组 01'], 'ready', 3]);
  // The third case is given to a writer beside the recomposer. The record of the fourth is sent back.
  const second = await resume(state, g, true);
  assert.deepEqual([handed.length, second.actions.map((action) => action.label).sort(), second.to_check], [2, ['编写 02', '重组 03'], 1]);
  const own = join('cases', c.k, 'plan', `${c.plan.index}.json`), asLeft = JSON.stringify({ schema: 'plan-ir@1', item: c.plan.item, handling: 'handled', text: '合成', steps: [], expects: [] });
  await mkdir(dirname(own), { recursive: true }); await writeFile(own, asLeft);
  const made = await next(state, '重组 01', g);
  assert.deepEqual([b.stage, b.after_record, e.after_record?.taken, made.to_check, made.actions], ['ready', undefined, true, 1, []]);
  const last = await resume(state, g, true);
  assert.deepEqual([last.actions.map((action) => action.label), last.to_check, last.running.sort(), readFileSync(own, 'utf8')], [['编写 04'], undefined, ['编写 02', '编写 04', '重组 03'], asLeft]);
  assert.equal(d.stage, 'recomposing');
});

test('a plan that went along with its record keeps the audit that released it where an auditor would be given the same brief, one whose brief is another is audited again, and one that a check sends back goes to its writer without it', async () => {
  const { state, cases: [a, b], open, calls, g } = await republished();
  const briefed = (args: string[]): string => flagOf(args, '--plans')!, own = (c: CaseState): string => join('cases', c.k, 'plan');
  const run: RunTool = async (skill, tool, args, stdin) => {
    if (tool !== 'fidelity-brief.ts') return g.run(skill, tool, args, stdin);
    calls.push({ tool: `${skill}/${tool}`, args });
    // The tool leaves the brief behind, and says of the first plan alone that its own judgment holds.
    mkdirSync(flagOf(args, '--out')!, { recursive: true }); writeFileSync(join(flagOf(args, '--out')!, 'x.brief.json'), '{}');
    if (briefed(args) !== own(a)) writeFileSync(join(flagOf(args, '--out')!, 'x.verdict.json'), '{}');
    return ok(JSON.stringify({ briefs: [{ file: 'x.json', ...(briefed(args) === own(a) ? { released: true } : {}) }] }));
  };
  const audits = (c: CaseState): string[] => calls.filter((call) => call.tool.endsWith('/fidelity-apply.ts') && briefed(call.args) === own(c)).map(() => c.k);
  await renew(state, open, { recompose: true }, { ...g, run }); await resume(state, { ...g, run });
  assert.deepEqual([a.stage, a.device_passed, planOf(a).fidelity, planOf(a).recomposition.record_sha256, audits(a), existsSync(join('cases', a.k, 'audit'))], ['ready', true, { steps: [] }, 'new', [], false]);
  assert.equal(readFileSync(join('cases', a.k, 'ready', `${a.plan.index}.json`), 'utf8'), readFileSync(join(own(a), `${a.plan.index}.json`), 'utf8'));
  // The record of the second is another one now. Its plan is judged by the checks and an audit, and what was said of it before is not in it.
  await next(state, '重组 01', { ...g, run });
  assert.deepEqual([b.stage, planOf(b).fidelity, audits(b)], ['ready', undefined, [b.k]]);

  const refused = await republished(), [c] = refused.cases, sendsBack: RunTool = async (skill, tool, args, stdin) => (tool === 'check-plan.ts' ? { code: 65, stdout: JSON.stringify({ problems: [{ pointer: '/steps/0', message: 'a fault of the plan' }] }), stderr: '' } : refused.g.run(skill, tool, args, stdin));
  await renew(refused.state, refused.open, { recompose: true }, { ...refused.g, run: sendsBack }); await resume(refused.state, { ...refused.g, run: sendsBack });
  assert.match(refused.note('write', c), /Your plan was ready, and the checks as they are now send it back: .*a fault of the plan/);
  assert.deepEqual([c.stage, planOf(c).recomposition.record_sha256, planOf(c).fidelity], ['writing', 'new', undefined]);
});

test('manuals published again while the note of an audit waits for a writer: it gets there whole, with what the new manuals changed', async () => {
  const { state, cases: [, , , , e], open, g, note } = await republished();
  const waiting = `The findings of the audit: "${'合成：前面的部分都成立。'.repeat(300)}不成立的在最后"`;
  Object.assign(e, { stage: 'accepted', carry: waiting });
  await renew(state, open, { recompose: true }, g); await resume(state, g);
  assert.ok(note('write', e).includes(waiting));
  assert.match(note('write', e), /not the same any more: manual\/limits\. Your plan rests on them/);
});

test('manuals published again under another version of the pack: a plan that an audit had sent back goes along with its record and is audited, and one whose texts changed goes to its writer with that and what the audit had found', async () => {
  const { state, cases: [a, , , , e], open, g, note, calls } = await republished();
  for (const c of [a, e]) Object.assign(c, { stage: 'stopped', stop_kind: 'audit_refused', stopped: '合成', audit_note: AS_SENT_BACK, carry: AS_SENT_BACK, audits: 2 });
  await renew(state, open, { recompose: true }, g);
  assert.deepEqual([a, e].map((c) => [c.after_record?.plan, c.audit_note]), [['handed_in', undefined], [undefined, undefined]]);
  await resume(state, g);
  const plan = planOf(a);
  assert.deepEqual([a.stage, a.audit_before, plan.quote.reference, plan.recomposition.record_sha256, plan.fidelity], ['ready', undefined, entryAt('b', 'commands/pool', 11), 'new', undefined], 'audited as a plan of the record and the tree of now, and let go');
  assert.equal(calls.some((call) => call.tool === 'case-compile/task-brief.ts' && flagOf(call.args, '--role') === 'write' && flagOf(call.args, '--case') === a.autoid), false);
  assert.match(note('write', e), /not the same any more: manual\/limits\. Your plan rests on them[^]*\nAn audit under an earlier version of the pack sent the plan of this case back, as the plan was then\.\nThe findings of the audit: a synthetic finding$/);
});

test('an audit that goes on after a renewal that could not open its run is given the whole plan, although the renewal had put its texts into files', async () => {
  const { state, c, t } = await givenBack(), folder = readdirSync(CASE1).sort();
  assert.ok(folder.includes('hold.py') && JSON.parse(inPlan('01.json')).scripts[0].program === undefined, folder.join());
  Object.assign(c, { stage: 'auditing' });
  await mkdir(join('cases', '01', 'audit'), { recursive: true });
  for (const name of ['01.x.brief.json', '01.x.verdict.json']) await writeFile(join('cases', '01', 'audit', name), '{}');
  let seen: unknown;
  const holds: RunTool = async (skill, tool, args, stdin) => {
    if (tool !== 'fidelity-apply.ts') return t.run(skill, tool, args, stdin);
    seen = JSON.parse(readFileSync(join(flagOf(args, '--plans')!, '01.json'), 'utf8')).scripts;
    return ok(JSON.stringify({ ready: true, merged: [], skipped: [], attention: [], rows: [] }));
  };
  await next(state, '审计 01', gates(holds));
  assert.deepEqual([c.stage, seen], ['ready', withTexts().scripts]);
});

test('a file beside a plan that the plan passed over goes when the plan is taken: no later note names a text that is not there', async () => {
  const { state, g } = await givenBack(), own = JSON.parse(inPlan('01.json'));
  own.scripts[0].program = 'print(2)\n';
  await writeFile(join(CASE1, '01.json'), JSON.stringify(own, null, 1));
  await next(state, '编写 01', g);
  assert.deepEqual([readdirSync(CASE1), JSON.parse(inPlan('01.json')).scripts[0].program], [['01.json'], 'print(2)\n']);
});

test('manuals published again while a writer had its texts in files: the plan names the tree that is read now, and is still what ran', async () => {
  const { state, cases: [, , c], open, g, note } = await republished(), folder = join('cases', '02', 'plan'), { scripts, steps, ...rest } = withTexts();
  const expects = (letter: string, n: number) => [{ after: 2, locator: { reference: entryAt(letter, 'commands/pool', n) } }], whole = { ...rest, item: 'doc:02', expects: expects('a', 1), scripts, steps };
  const beside = { ...whole, scripts: scripts.map(({ name, purpose }) => ({ name, purpose })), steps: steps.map((step) => ({ ...step, file: { path: step.file.path, from: 'peer.py' } })) };
  for (const [name, text] of [['02.json', JSON.stringify(beside)], ['hold.py', HOLD], ['wire.py', WIRE], ['peer.py', PEER]] as const) await writeFile(join(folder, name), text);
  Object.assign(c, { stage: 'writing', prior: [{ plans: 'plans-0', returns: 'returns-0' }], ran_sha256: shaOf(planText(whole)) });
  await renew(state, open, { recompose: true }, g);
  assert.deepEqual(JSON.parse(readFileSync(join('renew-1', 'before', '02', 'plan', '02.json'), 'utf8')), whole, 'what it was is kept with its texts');
  await resume(state, g);
  assert.equal(c.stage, 'writing', c.stopped ?? c.carry);
  assert.deepEqual([JSON.parse(readFileSync(join(folder, '02.json'), 'utf8')).expects, readdirSync(folder).sort(), readFileSync(join(folder, '900001_peer.py'), 'utf8') === PEER], [[{ after: 2, locator: { reference: shortReference(entryAt('b', 'commands/pool', 11)) } }], ['02.json', '900001_peer.py', 'hold.py', 'wire.py'], true]);
  await next(state, '编写 02', g);
  assert.deepEqual([c.stage, c.attempts.write], ['writing', 2]);
  assert.match(note('write', c), /The writer before you handed in the plan of the last round as it was/);
});

test('a record taken along that the Hub gives no answer for waits with its case and is handed in again; it stops no case', async () => {
  let answers = false, killed: PipelineState | undefined;
  const { state, cases: [a, , c, d, e], open, handed, g } = await republished(() => (answers ? undefined : { code: SYSEXITS.EX_UNAVAILABLE, stdout: '', stderr: '暂时不可用：合成，没有应答' }));
  // What a command leaves that ends while its hand-in is under way.
  const saves: Gates = { ...g, save: async () => { if (killed === undefined && state.cases.some((row) => row.hand_in)) killed = structuredClone(state); } };
  const step = await renew(state, open, { recompose: true }, saves);
  const waiting = [a, c, d, e];
  assert.deepEqual(waiting.map((row) => [row.stage, row.stopped, row.hand_in]), waiting.map(() => ['recomposing', undefined, undefined]));
  assert.deepEqual([step.stopped, step.all_done, step.unanswered?.map((row) => row.label)], [[], false, ['重组 00', '重组 02', '重组 03', '重组 04']]);
  assert.match(step.unanswered![0]!.reason, /合成，没有应答/);
  const again = await resume(state, g);
  assert.deepEqual([again.stopped, again.unanswered?.length, handed.length], [[], 4, 4], 'asked once for each batch by each command');
  answers = true;
  for (const [from, left] of [['the answer comes later', state], ['the command had ended in its hand-in', killed!]] as const) {
    const at = handed.length, went = await resume(left, g);
    assert.deepEqual(handed.slice(at).map((row) => row.length - 1), [3, 1], from);
    assert.deepEqual([left.cases[0]!.stage, went.stopped, went.unanswered], ['ready', [], undefined], from);
  }
});

test('a renewal before the last one is over goes on with what that one took along, plans too; its new recomposition run has the specification of the first', async () => {
  for (const recompose of [true, false]) {
    let late = 0;
    const w: Awaited<ReturnType<typeof republished>> = await republished(() => { w.clock.now = late; return undefined; });
    const { state, cases: [a, b, c, d], open, handed, calls, g, clock } = w;
    // A rework and a renewal for the pack alone open a plan run only: their records name no specification.
    const { spec, ...later } = open, recorded = () => JSON.parse(readFileSync(state.open!, 'utf8')) as Record<string, unknown>;
    late = 1000;
    await assert.rejects(renew(structuredClone(state), later, { recompose: true, opened: 'gone.json' }, g), /gone\.json/);
    await renew(state, later, { recompose: true, opened: 'open-compile.json' }, g);
    assert.equal(flagOf(openCalls(calls).at(-1)!, '--evidence'), JSON.stringify(spec));
    assert.deepEqual([a.stage, d.stage, d.deferred_record === undefined], ['accepted', 'recomposing', false], 'the time was over: the first waits for its plan, the fourth for its hand-in');

    const before = handed.length;
    clock.now = recompose ? 400 : 1000;
    await renew(state, recorded(), { ...(recompose ? { recompose, opened: 'open-compile.json' } : {}) }, g);
    // On the recomposition run it is at, the command itself goes on with the first plan.
    if (!recompose) assert.equal(a.stage, 'ready');
    assert.deepEqual([...(recompose ? [a] : []), c, d].map((row) => [row.after_record?.taken, row.after_record?.plan, row.after_record?.passed]), [...(recompose ? [[true, 'ready', true]] : []), [true, undefined, undefined], [true, 'ready', true]]);
    assert.deepEqual([b.stage, b.after_record?.plan, handed.length - before], [recompose ? 'queued' : 'recomposing', 'ready', recompose ? 1 : 0], 'a plan whose record is made again waits for it');
    // The recomposer of the second case is told that its record is in place.
    assert.ok(existsSync(join(state.records_dir, `${b.recompose.index}.json`)));

    clock.now = 400; late = 400;
    const went = await resume(state, g);
    const letter = recompose ? 'c' : 'b';
    assert.deepEqual([a.stage, planOf(a).quote.reference, handed.at(-1)], ['ready', entryAt(letter, 'commands/pool', letter === 'c' ? 21 : 11), [BATCH2, d.recompose.item]]);
    assert.deepEqual([went.stopped, state.cases.some((row) => row.deferred_record !== undefined)], [[], false]);

    // Where that recomposer failed, the next renewal has the record made again too: the plan in place was written from the record before.
    b.stage = 'stopped'; b.stopped = '合成：没有写出记录'; delete b.action;
    await renew(state, recorded(), {}, g);
    assert.deepEqual([b.stage, b.after_record !== undefined], ['recomposing', true]);
  }
});

// Up to 24 finished cases were made again for one quote, or for a check that had not run.
test('a refusal that names one record of a hand-in is of that record alone, and a check that did not run is none', async () => {
  const whole = (item: string): ToolRun => ({ code: 1, stderr: '', stdout: `合成答复\n供模型引用\n${JSON.stringify({ call_result: 'error', acceptance: 'not_accepted', errors: [{ code: 'QUOTE_MISMATCH', item, message: '合成：引文不实' }] })}` });
  const w: Awaited<ReturnType<typeof republished>> = await republished((items) => { const bad = w.cases[2].recompose.item; return items.includes(bad) ? whole(bad) : undefined; });
  const { state, cases: [a, , c, , e], open, handed, g, note } = w;
  await renew(state, open, { recompose: true }, g);
  assert.deepEqual(handed.slice(0, 2), [[REC2, a.recompose.item, c.recompose.item, e.recompose.item], [REC2, a.recompose.item, e.recompose.item]], 'the others go in again at once, without it');
  assert.deepEqual([a, c, e].map((row) => [row.stage, row.record_accepted]), [['accepted', true], ['queued', false], ['accepted', true]]);
  await resume(state, g);
  assert.match(note('recompose', c), /合成：引文不实/);

  const later = await republished(), before = structuredClone(later.state), broken: RunTool = (skill, tool, args, stdin) => (tool === 'check-record.ts' ? Promise.resolve({ code: 1, stdout: '', stderr: 'spawn node EAGAIN' }) : later.g.run(skill, tool, args, stdin));
  await assert.rejects(renew(later.state, later.open, { recompose: true }, { ...later.g, run: broken }), /沿用的重组记录 00 没有检查成.*spawn node EAGAIN/);
  // Nothing was saved. The next start finds the state as it was and the plans under a tree that only the folder of that renewal names: their texts stand.
  await renew(before, later.open, { recompose: true }, later.g);
  assert.deepEqual(before.cases.map((row) => row.after_record?.carry?.includes('not the same any more') ?? false), [false, false, false, false, true]);
});

// Opened with the case in it before anyone had ruled, the plan run of the batch would refuse the first merge of the batch for a plan that nobody wrote.
test('a case that is ruled on is in a plan run of its batch from then on, where the one the batch had was opened without it; one that only rested in the last round was in it', async () => {
  for (const ruled of [true, false]) {
    const { state, t } = await afterDevice(([a, b]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'pass' }]), [a, b, c] = state.cases as [CaseState, CaseState, CaseState], first = 'run_01' + 'k'.repeat(24);
    a.batch = 1; b.batch = c.batch = 2; b.passed_in = 'returns-0'; Object.assign(c, { stage: 'excluded', excluded: CLOSING.author_conflict });
    const batches = (...second: CaseState[]) => [{ batch: 1, total: 2, cases: [a.autoid] }, { batch: 2, total: 2, cases: second.map((row) => row.autoid) }], runs = (plan_run: string, late_run: string) => new Map([[2, { plan_run, recompose_run: BATCH2, recompose_record: wordOf(3), late_run }]]);
    if (ruled) await writeFile('scope.md', `## Case ${c.autoid}\nUser decision: 合成：照作者写的测\n`);
    const open = { ...OPENED, exclude: [b.autoid, c.autoid], batches: batches(b) };
    await writeFile('open-compile.json', JSON.stringify(open)); await writeBatchRuns('open-compile.json', runs(state.plan_run, first));
    const run: RunTool = async (skill, tool, args, stdin) => {
      if (tool === 'open-batch.ts') { t.calls.push({ tool, args }); await writeBatchRuns(flagOf(args, '--open')!, runs(NEXT_PLAN, LATE2)); return ok(); }
      const got = await t.run(skill, tool, args, stdin);
      if (tool === 'open-compile.ts') { const file = flagOf(args, '--out')!; await writeFile(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), batches: ruled ? batches(b, c) : batches(b) })); }
      return got;
    };
    await renew(state, open, {}, gates(run));
    assert.deepEqual(t.calls.filter((call) => call.tool === 'open-batch.ts').map((call) => [flagOf(call.args, '--open'), flagOf(call.args, '--batch')]), ruled ? [[join('renew-1', 'open-compile.json'), '2']] : [], String(ruled));
    assert.deepEqual(t.calls.filter((call) => call.tool === 'case-compile/refresh-late.ts').map((call) => flagOf(call.args, '--from')).slice(0, 1), [ruled ? LATE2 : first]);
    assert.equal(c.stage === 'excluded', !ruled);
  }
});

test('a case that waits for a check of the executor goes along to a new recomposition run with its record, and keeps what people are told of it', async () => {
  const one = await republished(), c = one.cases[2]!;
  Object.assign(c, { stage: 'stopped', stopped: lackingCause('same'), stop_kind: 'check_lacking', lacks: 'same' });
  const step = await renew(one.state, one.open, { recompose: true }, one.g);
  assert.deepEqual([c.stage, c.excluded, c.stop_kind, c.stopped, c.lacks, c.record_accepted, c.after_record], ['excluded', STOPS.check_lacking, 'check_lacking', '执行器还不能比较前后两次读数。', 'same', true, undefined]);
  assert.ok(one.handed[0]!.includes(c.recompose.item), 'the run the compile is at has its record');
  assert.equal(flagOf(openCalls(one.calls).at(-1)!, '--exclude'), c.autoid);
  assert.deepEqual(cameOf(step).lacking, someOf(2));
});

test('a case that waits for a ruling: its record goes along, a corrected manual ends the wait, and where all cases wait nothing is opened', async () => {
  // Two analyses named the same sentence of the test case.
  const waiting = async (row: CaseState, reference = `src:${'5'.repeat(64)}`, closing: string = CLOSING.author_conflict) => {
    row.stage = 'excluded'; row.excluded = closing; row.device_rounds = 2; row.prior = [{ plans: 'plans-0', returns: 'returns-0', notes: 'notes-0' }];
    await mkdir('notes-0', { recursive: true });
    for (const [n, dir] of ['notes-0', 'notes'].entries()) await writeFile(join(dir, `${row.k}.json`), JSON.stringify({ round: n + 1, cases: { [row.autoid]: { round: n + 1, judged: '合成', remedy: '合成', attribution: 'author_input', ...(closing === CLOSING.unsupported ? { evidence: 'synthetic: not supported' } : {}), author_conflict: { author: '合成', manual: closing === CLOSING.unsupported ? '合成：不支持' : '合成', reference } } } }));
  };
  const one = await republished(), third = one.cases[2];
  await waiting(third);
  assert.equal(cameOf(await renew(one.state, one.open, { recompose: true }, one.g)).recomposed_again, 2, 'the second, whose text is another one now, and the fourth, whose record the Hub refused: the record of one that stays out is not made again');
  assert.deepEqual([third.stage, third.excluded, third.record_accepted, third.after_record], ['excluded', CLOSING.author_conflict, true, undefined]);
  assert.ok(one.handed[0]!.includes(third.recompose.item), 'the run the compile is at has its record');
  assert.equal(flagOf(openCalls(one.calls).at(-1)!, '--exclude'), third.autoid);
  await writeFile('scope.md', `# User verbatim scope (recorded by main session)\n\n## Case ${third.autoid}\nUser decision: test it as written\n`);
  await renew(one.state, JSON.parse(readFileSync(one.state.open!, 'utf8')), {}, one.g);
  assert.deepEqual([third.record_accepted, third.prior?.length, ['accepted', 'writing'].includes(third.stage)], [true, 2, true], JSON.stringify(third));

  // The sentence by which the manual, too, says that it is not supported is another one now.
  const two = await republished(), again = two.cases[2];
  await waiting(again, entryAt('a', 'manual/limits', 8), CLOSING.unsupported);
  const step = await renew(two.state, two.open, { recompose: true }, two.g);
  assert.deepEqual(cameOf(step).corrected, someOf(2));
  assert.deepEqual([again.excluded, again.record_accepted, flagOf(openCalls(two.calls).at(-1)!, '--exclude')], [undefined, true, undefined]);

  for (const recompose of [false, true]) {
    const all = await republished(), plan = all.state.plan_run;
    for (const row of all.cases) await waiting(row);
    const kept = await renew(all.state, all.open, recompose ? { recompose } : {}, all.g);
    assert.deepEqual([kept.kept, all.state.plan_run, all.cases.every((row) => row.stage === 'excluded'), openCalls(all.calls).length, existsSync('renew-1')], [true, plan, true, recompose ? 1 : 0, false]);
    assert.deepEqual(cameOf(kept), { what: 'nothing_to_compile', conflicts: 5 });
  }
});

test('manuals the Hub was only reading again renew nothing', async () => {
  const { state, open, calls, g } = await republished(), plan = state.plan_run;
  // The runs the compile is at name the versions of their packs, and the new ones read the tree they read.
  const same = async (dir: string) => writeFile(join(dir, 'run.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8')), root: 'a'.repeat(64), pack: 'synthetic@1' }));
  await same('plan-run'); await same('recompose-run');
  const run: RunTool = async (skill, tool, args, stdin) => { const did = await g.run(skill, tool, args, stdin); if (tool === 'download-run.ts') await same(flagOf(args, '--out')!); return did; };
  const step = await renew(state, open, { recompose: true }, { ...g, run });
  assert.deepEqual([step.kept, state.plan_run, state.cases.map((row) => row.stage), calls.some((call) => call.tool === 'recompose/submit-records.ts'), existsSync('renew-1')], [true, plan, ['ready', 'ready', 'ready', 'ready', 'ready'], false, false]);
});

test('renew onto a new booking omits the released booking\'s pinned bed documents so open-compile binds the new booking\'s revisions', async () => {
  let head = OTHER_BED_DOCS;
  const { state, t } = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })), { bookingDocuments: () => head });
  head = BED_DOCS;
  const newBooking = 'run_01newbookingnewbooking0001';
  const step = await renew(state, { ...OPENED, version: 'v1' }, { booking: newBooking, bookingAcquired: true }, gates(t.run));
  assert.equal(cameOf(step).carried, 3);
  const openArgs = openCalls(t.calls).at(-1)!;
  assert.equal(flagOf(openArgs, '--booking'), newBooking);
  assert.equal(flagOf(openArgs, '--booking-acquired'), 'yes');
  assert.equal(flagOf(openArgs, '--version'), 'v1');
  assert.deepEqual([flagOf(openArgs, '--contract'), flagOf(openArgs, '--inventory'), flagOf(openArgs, '--profile')], [undefined, undefined, undefined], 'renew onto a different booking does not forward the earlier booking\'s bed documents');
  const recorded = JSON.parse(readFileSync(state.open!, 'utf8'));
  assert.deepEqual([recorded.booking, recorded.contract, recorded.inventory, recorded.profile], [newBooking, BED_DOCS.contract, BED_DOCS.inventory, BED_DOCS.profile]);
});

test('every host that a plan can use is read once at the start, and a writer is told which reads are on their way and which brought nothing', async () => {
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
      if (host === 'server999') writeFileSync(out + '.why', '没有读设备：bed-a/server999：合成原因\n');
      if (host === 'clientc') writeFileSync(out, `# 主机 clientc\n# 仅供\n${out.includes('python-') ? 'h2-4.1.0.dist-info\n' : 'Linux 6.6\n/usr/bin/curl\n'}`);
    }
  };
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, booking: 'run_01bookingbookingbooking0', inventory: 'doc:doc:selected-inventory' }, 'synthetic-model');
  const every = ['clientc', 'clientd', 'server231', 'server213', 'server999'];
  assert.deepEqual(state.host_reads?.hosts, every, 'the load balancer is none');

  await resume(state, { ...gates(t.run), start });
  assert.deepEqual(
    started.filter((s) => s.tool === 'case-compile/host-read.ts').map((s) => [s.args[s.args.indexOf('--host') + 1], s.args[s.args.indexOf('--out') + 1], s.stdin]),
    ['host', 'python'].flatMap((kind) => every.map((host) => [host, join('host-reads', `${kind}-${host}.txt`), 'synthetic-token-1234\n'])),
  );
  writeFileSync(join('host-reads', 'ports-routerb.txt'), '# 主机 routerb\n# 仅供\nLISTEN 443\n');
  writeFileSync(join('host-reads', 'python-routerb.txt'), '# Read-only output of host routerb\n1 0 lrwxrwxrwx 1 root root 9 Jan 1 2020 /usr/bin/python3 -> python3.8\n/usr/lib/python3/dist-packages: yaml-5.3\n/usr/local/lib/python3.8/dist-packages: wire-4.1.0 frames-6.0.1\n');
  await writeFile(join('records', '00.json'), '{}');
  await next(state, '重组 00', { ...gates(t.run), start });
  const writerCall = t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts' && c.args.includes('write')).at(-1)!;
  // What a read says that is there stands in the task itself; the note names what is on its way and what brought nothing.
  assert.match(flagOf(writerCall.args, '--given')!, /^Reads of the test hosts are in host-reads: 1 more stand there, named by host and by the number of the case they were made for; host-clientd\.txt, host-server231\.txt, .*python-server213\.txt are being read and may not be there yet; not read: server999$/m);

  // A compile that was begun by a pack before 3.43 had three hosts read by the names of six tools: all of them are read when it goes on, and the packages not twice.
  const { asked, files, ...before } = state.host_reads!, packages = (all: Record<string, unknown>) => Object.fromEntries(Object.entries(all).filter(([name]) => name.startsWith('python-')));
  state.host_reads = { ...before, hosts: every.slice(0, 1), packages: every, files: { clientc: join('host-reads', 'env-clientc.txt'), ...packages(files) as Record<string, string> }, asked: { clientc: Date.now(), ...packages(asked) as Record<string, number> } };
  const at = started.length;
  await resume(state, { ...gates(t.run), start });
  assert.deepEqual(started.slice(at).map((s) => s.args[s.args.indexOf('--out') + 1]), every.map((host) => join('host-reads', `host-${host}.txt`)));
  assert.deepEqual([state.host_reads.hosts, state.host_reads.packages], [every, undefined]);

  // What brought nothing is sent again when its time is over, three times in all: a host that gave a reason, and those whose read ended without one. A text that is there is not.
  const sentSince = (from: number) => started.slice(from).map((s) => s.args[s.args.indexOf('--out') + 1]!.replace(/^.*\//, ''));
  const silent = ['host', 'python'].flatMap((kind) => every.slice(1).map((host) => `${kind}-${host}.txt`));
  for (const [round, wanted] of [[1, silent], [2, silent], [3, []]] as const) {
    let from = started.length;
    await resume(state, { ...gates(t.run), start });
    assert.deepEqual(sentSince(from), [], `round ${round}: nothing is sent again within its time`);
    for (const name of Object.keys(state.host_reads!.asked)) state.host_reads!.asked[name]! -= 11 * 60_000;
    from = started.length;
    await resume(state, { ...gates(t.run), start });
    assert.deepEqual(sentSince(from), wanted, `round ${round}`);
  }
  assert.ok(started.every((s) => s.args[s.args.indexOf('--wait') + 1] === '540'), 'a read nobody waits for may wait nine minutes for the Hub');
});

test('once the hosts have said which packages their Python has, the names of each package are read, on one host and in two reads, and no writer is told of them', async () => {
  await world(1);
  await mkdir(join('plan-run', 'sources'), { recursive: true });
  const device = (name: string, type: string, n: number) => ({ name, type, ipv4: [`192.0.2.${n}/24`], ipv6: [] });
  await writeFile(join('plan-run', 'sources', 'inventory.json'), JSON.stringify({ schema: 'test-bed-manifest@1', beds: [{ name: 'bed-a', devices: [device('dev0', 'load-balancer', 10), device('client0', 'client', 20), device('server0', 'server', 30), device('server1', 'server', 31)], services: [], reserved: [] }] }));
  const t = tools((tool) => (tool === 'submit-records.ts' ? accepted('n/r00') : undefined)), folder = '/usr/local/lib/python3.8/dist-packages', sent: Array<{ host: string; line: string; out: string }> = [];
  const has: Record<string, string> = { client0: 'wire-4.1.0 frames-6.0.1', server0: 'wire-4.1.0', server1: 'wire-4.2.0' };
  const start = (_skill: string, _tool: string, args: string[]): void => {
    const [host, line, out] = ['--host', '--line', '--out'].map((name) => args[args.indexOf(name) + 1]!) as [string, string, string];
    sent.push({ host, line, out });
    if (line === HOST_PACKAGES_LINE) writeFileSync(out, `# Read-only output\n# It shows\n 1 0 lrwxrwxrwx 1 root root 9 Jan 1 2020 /usr/bin/python3 -> python3.8\n/usr/lib/python3/dist-packages: yaml-5.3\n${folder}: ${has[host]}\n`);
    if (out.endsWith('-values.txt')) writeFileSync(out, '# Read-only output\n# It shows\n#\n');
  };
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, booking: 'run_01bookingbookingbooking0', inventory: 'doc:doc:selected-inventory' }, 'synthetic-model');
  await resume(state, { ...gates(t.run), start });
  assert.ok(sent.every(({ out }) => !/names-/.test(out)), 'which packages there are is not known yet');
  const at = sent.length;
  await resume(state, { ...gates(t.run), start });
  const lines = (host: string, name: string) => { const { structure, values } = packageLines(folder, name)!; return [{ host, line: structure, out: join('host-reads', `names-${name}.txt`) }, { host, line: values, out: join('host-reads', `names-${name}-values.txt`) }]; };
  assert.deepEqual(sent.slice(at), [...lines('client0', 'frames-6.0.1'), ...lines('client0', 'wire-4.1.0'), ...lines('server1', 'wire-4.2.0')]);
  await resume(state, { ...gates(t.run), start });
  assert.equal(sent.length, at + 6, 'nothing is read twice');
  await writeFile(join('records', '00.json'), '{}');
  await next(state, '重组 00', { ...gates(t.run), start });
  const given = flagOf(t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts' && c.args.includes('write')).at(-1)!.args, '--given') ?? '';
  assert.doesNotMatch(given, /names-|more stand there/);
});

/** The first batch of the round goes out for its test execution, and comes back. */
const outAndBack = { out: async () => { await mkdir('merge-1', { recursive: true }); await writeFile(join('merge-1', 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: OPEN.plan_run, merge_run: 'run_01mergemergemergemerge01', workbook: 'src:x', xlsx: 'x', items: 1 })); },
  back: async () => { await mkdir('returns-1', { recursive: true }); await writeFile(join('returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: [{ item: '990000000000002001', verdict: 'pass' }] }] })); } };

// While a job holds the test environment the Hub refuses every read. With batches that go out while others are written, three refusals ended the reads of a compile, and its writers were told that the device gave no output.
test('a read sent while a batch is out for its test execution is none of the three: the reads of the hosts, of their packages and of the names in these are all sent again when it is back', async () => {
  await world(2);
  await mkdir(join('plan-run', 'sources'), { recursive: true });
  const device = (name: string, type: string, n: number) => ({ name, type, ipv4: [`192.0.2.${n}/24`], ipv6: [] });
  await writeFile(join('plan-run', 'sources', 'inventory.json'), JSON.stringify({ schema: 'test-bed-manifest@1', beds: [{ name: 'bed-a', devices: [device('dev0', 'load-balancer', 10), device('client0', 'client', 20)], services: [], reserved: [] }] }));
  const t = tools((tool) => (tool === 'submit-records.ts' ? accepted('n/r00') : undefined));
  let held = true, sent: string[] = [];
  const start = (_skill: string, _tool: string, args: string[]): void => {
    const out = args[args.indexOf('--out') + 1]!;
    sent.push(out.replace(/^.*[\\/]/, ''));
    if (held) writeFileSync(`${out}.why`, '合成：这次没有读\n');
    else writeFileSync(out, args.includes(HOST_PACKAGES_LINE) ? '# Read-only output\n# It shows\n 1 0 lrwxrwxrwx 1 root root 9 Jan 1 2020 /usr/bin/python3 -> python3.8\n/usr/local/lib/python3.8/dist-packages: wire-4.1.0\n' : '# Read-only output\n# It shows\n#\n');
  };
  const state = await initState('recompose-run', 'plan-run', { ...OPEN, booking: 'run_01bookingbookingbooking0', inventory: 'doc:doc:selected-inventory' }, 'synthetic-model'), g = { ...gates(t.run), start };
  const look = async (minutes = 11): Promise<string[]> => { for (const name of Object.keys(state.host_reads!.asked)) state.host_reads!.asked[name]! -= minutes * 60_000; sent = []; await resume(state, g); return sent; };
  const hosts = ['host-client0.txt', 'python-client0.txt'], names = ['names-wire-4.1.0.txt', 'names-wire-4.1.0-values.txt'];
  await outAndBack.out();
  assert.deepEqual([await look(), await look(), await look(), await look(), await look()], [hosts, [], [], [], []], 'each is sent once, and none again as long as the batch is out');
  await writeFile(join('records', '00.json'), '{}');
  await next(state, '重组 00', g);
  assert.equal(flagOf(t.calls.filter((c) => c.tool === 'case-compile/task-brief.ts' && c.args.includes('write')).at(-1)!.args, '--given'), 'The test hosts are not read yet, while a batch of this compile is out for its test execution, so their programs, ports, routes and Python packages are not known: client0');
  await outAndBack.back();
  assert.deepEqual([await look(0), await look(), await look(), await look()], [hosts, hosts, hosts, []], 'sent as soon as the batch is back, and three times from then on where the host does not answer');
  // The names in the packages are asked for by the same rule.
  const other = await initState('recompose-run', 'plan-run', { ...OPEN, booking: 'run_01bookingbookingbooking0', inventory: 'doc:doc:selected-inventory' }, 'synthetic-model');
  state.host_reads = other.host_reads!; held = false; await rm('returns-1', { recursive: true });
  for (const name of hosts) { await rm(join('host-reads', name), { force: true }); await rm(join('host-reads', `${name}.why`), { force: true }); }
  assert.deepEqual(await look(), hosts);
  held = true;
  assert.deepEqual([await look(), await look(), await look(), await look()], [names, [], [], []]);
  held = false; await outAndBack.back();
  assert.deepEqual([await look(0), await look()], [names, []]);
});

test('a writer that is sent out while a batch is out is told that the lines of the device are not read yet, and the next one after it finds them asked for again', async () => {
  let held = true;
  // Of the second line the device has nothing to show but its prompt, which was told as one line of output.
  const w = await readWorld((line, out) => { if (held) writeFileSync(`${out}.why`, '合成：这次没有读\n'); else writeFileSync(out, `# 合成\n# 合成\n${line === 'show widget size' ? 'DUT#' : 'widget-a 1'}\n`); }), g = { ...gates(w.run), start: w.start }, lines = ['show widget name', 'show widget size'];
  for (const c of w.state.cases.slice(1)) Object.assign(c, { stage: 'excluded', excluded: '合成' });
  const asked = (): string[] => w.started.splice(0).map(({ args }) => args[args.indexOf('--line') + 1]!), again = async (): Promise<string | null> => { const c = w.state.cases[0]!; Object.assign(c, { stage: 'accepted' }); delete c.action; for (const line of Object.keys(w.state.device_reads!.asked)) w.state.device_reads!.asked[line]! -= 11 * 60_000; await resume(w.state, g); return w.noteOf(); };
  const notYet = 'Not read yet on the device dev0, while a batch of this compile is out for its test execution: show widget name, show widget size';
  await outAndBack.out();
  await next(w.state, '重组 00', g);
  assert.deepEqual([asked(), w.noteOf()], [lines, notYet]);
  for (let n = 0; n < 4; n++) assert.deepEqual([await again(), asked()], [notYet, []], `look ${n}`);
  held = false; await outAndBack.back();
  await again();
  assert.deepEqual(asked(), lines);
  assert.equal(await again(), 'What the device dev0 printed without the configuration of any case is in device-reads: "show widget name" is in show-widget-name.txt (1 line), "show widget size" is in show-widget-size.txt (nothing was printed)');
});

test('a read is held only while a batch is out: not beside one that the Hub did not send and that nobody hands in again, and not where it has brought nothing three times', async () => {
  const lines = ['show widget name', 'show widget size'], held = `Not read yet on the device dev0, while a batch of this compile is out for its test execution: ${lines.join(', ')}`, missed = `Not read on the device dev0: ${lines.join(', ')}`;
  const begin = async (out: boolean) => {
    const w = await readWorld((_line, file) => { if (w.answers) writeFileSync(file, '# 合成\n# 合成\nwidget-a 1\n'); else writeFileSync(`${file}.why`, '合成：这次没有读\n'); }).then((made) => ({ ...made, answers: false })), g = { ...gates(w.run), start: w.start };
    for (const c of w.state.cases.slice(1)) Object.assign(c, { stage: 'excluded', excluded: '合成' });
    if (out) await outAndBack.out();
    /** What the writer is told eleven minutes later, and which lines are asked for then. */
    const look = async (): Promise<[string | null, string[]]> => {
      const c = w.state.cases[0]!, { asked } = w.state.device_reads!;
      for (const line of Object.keys(asked)) asked[line]! -= 11 * 60_000;
      Object.assign(c, { stage: 'accepted' }); delete c.action;
      await resume(w.state, g);
      return [w.noteOf(), w.started.splice(0).map(({ args }) => flagOf(args, '--line')!)];
    };
    await next(w.state, '重组 00', g);
    assert.deepEqual(w.started.splice(0).map(({ args }) => flagOf(args, '--line')), lines);
    return { w, look };
  };
  const run = 'run_01mergemergemergemerge01', goesIn = (kept: Record<string, unknown>) => writeFile('compile-checkpoint.json', JSON.stringify({ schema: 'compile-checkpoint@1', node: 'write_cases', ...kept }));
  const notSent = async (n: number) => { await mkdir(`returns-${n}`, { recursive: true }); await writeFile(join(`returns-${n}`, 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ job: 'x', ended: 'done', outcome: 'not_dispatched', missing_facts: [{ fact: '合成', next_action: '合成' }], rows: [] }] })); };

  // The batch is refused, handed in again by the flow and then by a new launch, and refused each time.
  const refused = await begin(true);
  assert.deepEqual(await refused.look(), [held, []]);
  await notSent(1); await goesIn({ unsent_tries: { [run]: { dir: 'returns-2', n: 1 } } });
  assert.deepEqual(await refused.look(), [held, []], 'its plans go in again');
  await notSent(2); await goesIn({ relaunch_resubmits: { [run]: 'returns-3' } });
  assert.deepEqual(await refused.look(), [held, []], 'and once more at the start of a launch');
  await notSent(3); refused.w.answers = true;
  assert.deepEqual((await refused.look())[1], lines, 'nothing is on the devices now');
  assert.match((await refused.look())[0]!, /^What the device dev0 printed .*"show widget name" is in show-widget-name\.txt \(1 line\)/);

  // Three times nothing before any batch went out.
  const silent = await begin(false);
  assert.deepEqual([(await silent.look())[1], (await silent.look())[1], await silent.look()], [lines, lines, [missed, []]]);
  await outAndBack.out();
  assert.deepEqual(await silent.look(), [missed, []], 'no batch is the reason');
  await outAndBack.back();
  assert.deepEqual(await silent.look(), [missed, []]);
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

test('incompatible execution_context discloses allowed sessions and stops at the incompatible recomposition gate', async () => {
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
  assert.equal(c.stage, 'stopped');
  assert.equal(c.attempts.recompose, 1);
  const note1 = c.stopped ?? '';
  assert.match(note1, /\/execution_context/);
  assert.match(note1, /"observer权限"/);
  assert.match(note1, /identity="observer"/);
  assert.equal(firstStep.actions.length, 0);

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

// The Hub took what was handed in and came to no judgement of it. On 2026-12-23 that was read as a refusal of 24 finished cases, and they left the compile. The words are those of that answer.
const BROKE = '未知（检查 workbook_verified 的被判对象没有构建出来）：包内函数的输出超过了大小上限，已被终止';
const recordAnswer = (rows: Array<[string, 'satisfied' | 'broke' | 'fail']>) => ok(`合成答复\n供模型引用\n${JSON.stringify({ call_result: 'ok', acceptance: 'accepted', result: { partitions: { accepted: rows.map(([item, how]) => ({ item, requirements: [{ requirement: 'record', status: how === 'satisfied' ? 'satisfied' : how === 'fail' ? 'unsatisfied' : 'pending', claims: how === 'satisfied' ? [] : [{ statement: how === 'fail' ? { text: '合成：缺前置', verdict: 'fail' } : { text: BROKE, verdict: 'error', reason: 'check_error' } }] }] })) } } })}`);

test('a record the Hub gave no judgement of goes in once more with the next hand-in; without one again its case waits with the record, and is no refused case', async () => {
  for (const second of ['satisfied', 'broke', 'fail'] as const) {
    await world(2);
    let answer: 'satisfied' | 'broke' | 'fail' = 'broke';
    const handed: string[][] = [];
    const t = tools((tool, args) => {
      if (tool !== 'submit-records.ts') return undefined;
      const items = readdirSync(flagOf(args, '--records')!).filter((name) => name.endsWith('.json')).map((name) => `n/r${name.slice(0, 2)}`);
      handed.push(items);
      return recordAnswer(items.map((item) => [item, item === 'n/r00' ? answer : 'satisfied']));
    });
    const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model'), [a, b] = state.cases as [CaseState, CaseState];
    for (const c of state.cases) { c.stage = 'recomposing'; c.attempts.recompose = 1; await writeFile(join('records', `${c.k}.json`), '{}'); }
    const first = await next(state, '重组 00', gates(t.run));
    assert.deepEqual([a.stage, a.stopped, first.stopped, first.queued, first.all_done, handed], ['recomposing', undefined, [], 1, false, [['n/r00']]], 'nothing is said of the case: it waits for the next hand-in and holds no place');
    answer = second;
    await next(state, '重组 01', gates(t.run));
    assert.deepEqual([handed.at(-1), b.stage], [['n/r00', 'n/r01'], 'writing'], 'the record of the other case goes in with it');
    const kind = { satisfied: undefined, broke: 'record_unjudged', fail: 'record_refused' }[second];
    assert.deepEqual([a.stage, a.stop_kind, a.record_asked], [second === 'satisfied' ? 'writing' : 'stopped', kind, undefined], second);
    if (second !== 'broke') continue;
    assert.equal(a.stopped, BROKE);
    // The compile goes on without the case. It keeps what the Hub said, and the record is not made again.
    b.stage = 'ready'; await mkdir(join('cases', '01', 'ready'), { recursive: true }); await writeFile(join('cases', '01', 'ready', '01.json'), '{}');
    const opened = tools((tool, args) => {
      const out = flagOf(args, '--out');
      if (tool === 'open-compile.ts') { mkdirSync(dirname(out!), { recursive: true }); writeFileSync(out!, JSON.stringify({ ...OPENED, plan_run: NEXT_PLAN })); }
      if (tool === 'download-run.ts') { mkdirSync(join(out!, 'briefs'), { recursive: true }); writeFileSync(join(out!, 'run.json'), JSON.stringify({ run: NEXT_PLAN })); }
      return tool === 'carry-plans.ts' ? ok(JSON.stringify({ carried: [] })) : undefined;
    });
    const step = await reopen(state, OPENED, undefined, gates(opened.run));
    assert.match(step.message, /；没有得到回答或判断的 1 条先不放进这一轮，其余的结束后接着做（00）。/);
    assert.deepEqual([a.stage, a.excluded, a.stop_kind], ['excluded', `重组后的用例交给 Hub 检查，没有得到结论（Hub 的答复：${BROKE}）`, 'record_unjudged']);
  }
});

/** Four cases of one batch whose merge the Hub gave no judgement of, twice; `cases` are the ones the Hub named, by their place. */
async function notJudged(count = 4) {
  const w = await afterDevice((ids) => ids.map((item) => ({ item, verdict: 'pass' })), { count });
  await rm('returns-1', { recursive: true });
  const ids = w.state.cases.map((c) => c.autoid);
  await writeFile('open-compile.json', JSON.stringify({ ...OPENED, batches: [{ batch: 1, total: 1, count, cases: ids }] }));
  w.state.open = 'open-compile.json';
  const apart = async (cases: number[], batch?: number) => {
    await writeFile('unjudged.json', JSON.stringify({ schema: 'merge-unjudged@1', plan_run: w.state.plan_run, run: 'run_01mergemergemergemerge0', ...(batch === undefined ? {} : { batch }), cases: cases.map((n) => ({ item: `doc:0${n}`, requirement: 'workbook_verified', words: BROKE })), said: BROKE }));
    return takeApart(w.state, w.state.open!, 'unjudged.json');
  };
  const rows = () => (JSON.parse(readFileSync(w.state.open!, 'utf8')).batches as Array<{ batch: number; of?: number; cases: string[] }>).map((row) => [row.batch, row.of, row.cases.map((id) => ids.indexOf(id))]);
  return { ...w, ids, apart, rows, open: () => JSON.parse(readFileSync(w.state.open!, 'utf8')) as Record<string, unknown> };
}

test('a batch the Hub gave no judgement of is halved down to single cases: no run is opened and no case leaves for it, until one that is alone waits with its plan', async () => {
  const { state, t, apart, rows, ids, open } = await notJudged();
  const step = await apart([0, 1, 2, 3]);
  assert.deepEqual([rows(), step.stopped, step.ready], [[[2, 1, [0, 1]], [3, 1, [2, 3]]], [], ['00', '01', '02', '03']]);
  assert.deepEqual(cameOf(step), { what: 'split', batch: 1, parts: [{ batch: 2, cases: 2 }, { batch: 3, cases: 2 }] });
  // The command was cut off before the state was written: the open record of the round says how the batches stand.
  for (const c of state.cases) delete c.part;
  await apart([0, 1], 2);
  assert.deepEqual(rows(), [[3, 1, [2, 3]], [4, 1, [0]], [5, 1, [1]]]);
  const alone = await apart([1], 5), waits = state.cases[1]!;
  assert.deepEqual([waits.stage, waits.stop_kind, waits.stopped, waits.excluded], ['excluded', 'hub_unjudged', BROKE, `写好的自动化用例交给 Hub 检查，没有得到结论（Hub 的答复：${BROKE}）`]);
  assert.deepEqual([alone.ready, alone.stopped, rows().length, openCalls(t.calls).length, state.plan_run], [['00', '02', '03'], [], 3, 0, OPEN.plan_run], 'the others stay in the round they are in');
  assert.equal(existsSync(join('cases', '01', 'ready', '01.json')), true);

  // The open record of the round counts for the runs that follow: what passed as a workbook of its own is delivered from it.
  await returned('returns-1-b3', [{ item: ids[2], verdict: 'pass' }, { item: ids[3], verdict: 'pass' }]);
  await returned('returns-1-b4', [{ item: ids[0], verdict: 'fail' }]);
  await rework(state, open(), 'returns-1-b3', undefined, gates(t.run));
  assert.deepEqual([rows(), state.cases.map((c) => [c.stage, c.passed_in])], [[[4, 1, [0]]], [['writing', undefined], ['excluded', undefined], ['ready', 'returns-1-b3'], ['ready', 'returns-1-b3']]]);
  Object.assign(state.cases[0]!, { stage: 'ready' });
  await returned(join('rework-2', 'returns-1-b4'), [{ item: ids[0], verdict: 'pass' }]);
  state.whole = NO_WHOLE;
  const over = await rework(state, open(), join('rework-2', 'returns-1-b4'), undefined, gates(t.run));
  assert.deepEqual([state.volume, state.cases.map((c) => c.whole), openCalls(t.calls).length], [{ n: 0, result: 'passed' }, [true, undefined, true, true], 1], over.message);
});

test('a batch of which the Hub judges nothing is not asked about down to each case: after its halves a case alone, and after a second one alone all that are left of it wait; where a part came through it is halved on', async () => {
  const { state, apart, rows } = await notJudged(8), stagesNow = () => state.cases.map((c) => c.stage === 'ready' ? 'ready' : c.stop_kind);
  await apart([0, 1, 2, 3, 4, 5, 6, 7]);
  await apart([0, 1, 2, 3], 2);
  await apart([4, 5, 6, 7], 3);
  assert.deepEqual(rows(), [[4, 1, [0]], [5, 1, [1, 2, 3]], [6, 1, [4]], [7, 1, [5, 6, 7]]]);
  await apart([0], 4);
  assert.deepEqual(stagesNow(), ['hub_unjudged', ...Array(7).fill('ready')], 'one case alone may be the one that breaks the check');
  await apart([1, 2, 3], 5);
  const over = await apart([4], 6);
  assert.deepEqual([stagesNow(), state.cases.every((c) => c.stopped === BROKE)], [Array(8).fill('hub_unjudged'), true]);
  assert.deepEqual(cameOf(over), { what: 'unjudged', cases: someOf(4), beside: someOf(1, 2, 3, 5, 6, 7) });

  // Another case alone in each run of the compile, so that two that break the check do not keep the others out of every one.
  const later = await notJudged(4);
  later.state.plan_history = [{ run: OPEN.plan_run, dir: 'plan-run' }];
  await later.apart([0, 1, 2, 3]);
  await later.apart([0, 1], 2);
  assert.deepEqual(later.rows(), [[3, 1, [2, 3]], [4, 1, [1]], [5, 1, [0]]]);

  const some = await notJudged(8);
  await some.apart([0, 1, 2, 3, 4, 5, 6, 7]);
  await mkdir('merge-1-b2'); await writeFile(join('merge-1-b2', 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: some.state.plan_run, merge_run: 'run_01mergemergemergemerge0' }));
  await some.apart([4, 5, 6, 7], 3);
  assert.deepEqual(some.rows(), [[2, 1, [0, 1, 2, 3]], [4, 1, [4, 5]], [5, 1, [6, 7]]]);
});

test('where the Hub judged some cases of a batch correct, those are one part and the rest is the other; a batch of one case that is all there is stops, and the compile is left without it', async () => {
  const some = await notJudged();
  await some.apart([1, 3]);
  assert.deepEqual(some.rows(), [[2, 1, [0, 2]], [3, 1, [1, 3]]]);
  await assert.rejects(takeApart(some.state, 'open-compile.json', 'plan-run/run.json'), /不是这一轮合并写的/);

  const only = await notJudged(1), step = await only.apart([0]);
  assert.deepEqual([only.state.cases[0]!.stage, only.state.cases[0]!.stop_kind, step.stopped.map((row) => row.reason)], ['stopped', 'hub_unjudged', [BROKE]]);
  await reopen(only.state, only.open(), undefined, gates(only.t.run));
  assert.deepEqual([only.state.cases[0]!.stage, openCalls(only.t.calls).length], ['excluded', 0]);
});

test('a case that waits is handed in again when the others have ended: a run is opened for it alone, with its plan as it was, and the others keep the workbooks they passed in', async () => {
  const { state, t, ids, open } = await notJudged(3), [a, b, c] = state.cases as [CaseState, CaseState, CaseState];
  for (const row of state.cases) row.part = row === c ? 3 : 2;
  Object.assign(c, { stage: 'excluded', stop_kind: 'hub_unjudged', stopped: BROKE, excluded: BROKE, ready_sha256: 'a'.repeat(64) });
  const early = await takeUp(state, open(), gates(t.run));
  assert.deepEqual([early.kept, c.stage, openCalls(t.calls).length], [true, 'excluded', 0], 'the others have not all passed with their workbooks');

  await returned('returns-1-b2', [{ item: ids[0], verdict: 'pass' }, { item: ids[1], verdict: 'pass' }]);
  state.volume = { n: 2, result: 'passed' }; state.device_reads = { booking: OPENED.booking, inventory: 'x', device: 'dev0', lines: {}, asked: {} };
  // The booking of the round is over, and the launch was given another one before this.
  await rebook(state, 'pipeline.json', state.open!, { booking: 'run_01anotherbookinganother0', bookingAcquired: true }, {});
  const step = await takeUp(state, open(), gates(t.run)), args = openCalls(t.calls).at(-1)!;
  assert.deepEqual([flagOf(args, '--exclude'), flagOf(args, '--booking'), flagOf(args, '--booking-acquired'), flagOf(args, '--out')], [[ids[0], ids[1]].join(','), 'run_01anotherbookinganother0', 'yes', join('reopen-1', 'open-compile.json')]);
  assert.deepEqual([a, b, c].map((row) => [row.stage, row.passed_in, row.whole, row.stop_kind, row.part]), [['ready', 'returns-1-b2', true, undefined, 2], ['ready', 'returns-1-b2', true, undefined, 2], ['ready', undefined, undefined, undefined, undefined]]);
  assert.deepEqual([readFileSync(join('cases', '02', 'ready', '02.json'), 'utf8'), state.volume, state.device_reads?.booking, step.ready], ['{"plan":"02 carried"}', undefined, 'run_01anotherbookinganother0', ['00', '01', '02']]);
  assert.deepEqual(cameOf(step), { what: 'taken_up', waited: someOf(2) });
  assert.deepEqual((JSON.parse(readFileSync(state.open!, 'utf8')).batches as Array<{ batch: number; cases: string[] }>).map((row) => [row.batch, row.cases]), [[1, [ids[2]]]], 'the Hub is given the batch whole again, with what is left of it');
});

test('a case that is taken up runs as a part of its batch beside the others of it, which passed without it: the next launch still finds every workbook passed as a whole, and takes up what waits then', async () => {
  const { state, t, ids, open } = await notJudged(3), [a, b, c] = state.cases as [CaseState, CaseState, CaseState];
  await writeFile('open-compile.json', JSON.stringify({ ...open(), batches: [{ batch: 1, total: 2, count: 2, cases: ids.slice(0, 2) }, { batch: 2, total: 2, count: 1, cases: ids.slice(2) }] }));
  a.batch = 1; b.batch = 1; c.batch = 2;
  for (const row of [b, c]) Object.assign(row, { stage: 'excluded', stop_kind: 'hub_unjudged', stopped: BROKE, excluded: BROKE });
  await returned('returns-1', [{ item: ids[0], verdict: 'pass' }]);
  await takeUp(state, open(), gates(t.run));
  assert.deepEqual([a.part, b.part, c.part], [undefined, 3, undefined]);
  assert.deepEqual((JSON.parse(readFileSync(state.open!, 'utf8')).batches as Array<{ batch: number; of?: number; cases: string[] }>).filter((row) => row.cases.includes(ids[1]!)).map((row) => [row.batch, row.of, row.cases]), [[3, 1, [ids[1]]]]);
  // The one passes now, and the Hub still judges nothing of the other.
  await returned(join('reopen-1', 'returns-1-b3'), [{ item: ids[1], verdict: 'pass' }]);
  Object.assign(c, { stage: 'excluded', stop_kind: 'hub_unjudged', stopped: BROKE, excluded: BROKE });
  const again = await takeUp(state, open(), gates(t.run));
  assert.deepEqual([again.kept, a.whole, b.whole, c.stage], [undefined, true, true, 'ready'], again.message);
});

test('a record the Hub never answered for waits, and goes in again as it was once the others have ended: nobody makes it again', async () => {
  await world(2);
  const record = '{"synthetic":"as its recomposer left it"}', handed: string[] = [];
  let answers = false;
  const t = tools((tool, args) => {
    const out = flagOf(args, '--out');
    if (tool === 'open-compile.ts') { mkdirSync(dirname(out!), { recursive: true }); writeFileSync(out!, JSON.stringify({ ...OPENED, plan_run: NEXT_PLAN })); }
    if (tool === 'download-run.ts') { mkdirSync(join(out!, 'briefs'), { recursive: true }); writeFileSync(join(out!, 'briefs', '00.md'), '合成简报'); writeFileSync(join(out!, 'run.json'), JSON.stringify({ run: NEXT_PLAN })); }
    if (tool !== 'submit-records.ts') return undefined;
    handed.push(readFileSync(join(flagOf(args, '--records')!, '00.json'), 'utf8'));
    return answers ? recordAnswer([['n/r00', 'satisfied']]) : { code: SYSEXITS.EX_UNAVAILABLE, stdout: '', stderr: '暂时不可用：合成的停机。' };
  });
  const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model'), [a, b] = state.cases as [CaseState, CaseState];
  Object.assign(a, { stage: 'recomposing', attempts: { recompose: 1, write: 0 } }); await writeFile(join('records', '00.json'), record);
  b.stage = 'ready'; await mkdir(join('cases', '01', 'ready'), { recursive: true }); await writeFile(join('cases', '01', 'ready', '01.json'), '{}');
  await next(state, '重组 00', gates(t.run));
  await returned('returns-1', [{ item: b.autoid, verdict: 'pass' }]);
  await reopen(state, OPENED, undefined, gates(t.run));
  assert.deepEqual([a.stage, a.stop_kind, a.excluded], ['excluded', 'record_unanswered', 'Hub 没有确认收到重组后的用例']);
  answers = true;
  await takeUp(state, OPENED, gates(t.run));
  await resume(state, gates(t.run));
  assert.deepEqual([handed, a.stage, b.whole], [[record, record], 'writing', true]);
  assert.deepEqual(t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts').map((call) => flagOf(call.args, '--role')), ['write']);
});

// Until 3.43.2 such a case went to a recomposer once more when the compile went on under another version of the pack, and its record was finished.
test('a finished record that the Hub gave no answer for goes in again as it is where the compile goes on under another version of the pack, in each form that an earlier version left it in: nobody makes it again', async () => {
  const record = '{"synthetic":"as its recomposer left it"}', stopped = 'Hub 尚未确认收到这一条的重组记录';
  for (const left of [{ stage: 'stopped', stop_kind: 'record_unanswered', stopped }, { stage: 'excluded', stop_kind: 'record_unanswered', stopped, excluded: STOPS.record_unanswered }, { stage: 'recomposing' }] as const) {
    await world(2);
    const handed: string[] = [], t = tools((tool, args) => {
      const out = flagOf(args, '--out');
      if (tool === 'open-compile.ts') { mkdirSync(dirname(out!), { recursive: true }); writeFileSync(out!, JSON.stringify({ ...OPENED, plan_run: NEXT_PLAN })); }
      if (tool === 'download-run.ts') { mkdirSync(join(out!, 'briefs'), { recursive: true }); writeFileSync(join(out!, 'briefs', '00.md'), '合成简报'); writeFileSync(join(out!, 'run.json'), JSON.stringify({ run: NEXT_PLAN, pack: 'case-compile@next' })); }
      if (tool === 'carry-plans.ts') return ok(JSON.stringify({ schema: 'carry-plans@1', carried: [], needs_recheck: [], skipped: { rework: [] } }));
      if (tool !== 'submit-records.ts') return undefined;
      handed.push(readFileSync(join(flagOf(args, '--records')!, '00.json'), 'utf8'));
      return recordAnswer([['n/r00', 'satisfied']]);
    });
    const state = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model'), [a, b] = state.cases as [CaseState, CaseState];
    state.open = 'open-compile.json'; await writeFile('open-compile.json', JSON.stringify(OPENED));
    await writeFile(join('records', '00.json'), record); await mkdir('records-submit'); await writeFile(join('records-submit', '00.json'), record);
    Object.assign(a, left, { attempts: { recompose: 1, write: 0 }, record_accepted: false, hand_in: { run: state.recompose_run, directory: 'records-submit', sha256: createHash('sha256').update(record).digest('hex'), answers_before: [], later_hand_in: false } });
    Object.assign(b, { stage: 'excluded', excluded: CLOSING.author_conflict });
    const step = await renew(state, OPENED, {}, gates(t.run));
    assert.deepEqual([a.stage, a.stopped, a.excluded, step.running, step.to_check], ['recomposing', undefined, undefined, [], 1], left.stage);
    await resume(state, gates(t.run));
    assert.deepEqual([handed, a.stage, t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts').map((call) => flagOf(call.args, '--role'))], [[record], 'writing', ['write']], left.stage);
  }
});

// Decision 388: until 3.42.0 the pack sent one more writer in the round, and a case whose second one brought no answer either had used the round.
test('a case whose writer brought no answer keeps its rounds, its draft and what its writer was told: it goes to a writer with them once before the run for delivery, and again when the others have ended', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]), c = state.cases[1]!, fact = '编写 01 的子代理没有交回结果';
  const briefs = () => t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write')).map((call) => call.args), plan = join('cases', '01', 'plan', '01.json');
  await rework(state, OPENED, 'returns-1', undefined, gates(t.run));
  // The checks sent back what the first writer of the round left, and the call of the second brought no answer.
  Object.assign(c, { write_again: 1, carry: 'The checks sent back the plan that is in the plan file: a synthetic fault', attempts: { recompose: 1, write: 2 } });
  await writeFile(plan, '{"plan":"01 the draft that was sent back"}'); c.draft_sha256 = shaOf('{"plan":"01 the draft that was sent back"}');
  const kept = structuredClone(c), step = await next(state, '编写 01', gates(t.run), false, fact);
  assert.deepEqual([step.nothing_left, c], [true, kept]);
  stopCase(state, '01', fact);
  assert.deepEqual([c.stage, c.stop_kind, c.stopped], ['stopped', 'write_unanswered', fact]);
  const open = () => JSON.parse(readFileSync(state.open!, 'utf8')) as Record<string, unknown>;
  // Nothing else is left to run in the round, and the others have a run for delivery to come. The case has a round of its own before that, with all it had.
  const first = briefs().length, own = await reopen(state, open(), undefined, gates(t.run));
  assert.deepEqual([own.actions.map((action) => action.label), briefs().length, state.volume, c.write_again, c.unwritten_rounds, flagOf(briefs().at(-1)!, '--note')], [['编写 01'], first + 1, undefined, undefined, undefined, kept.carry]);
  assert.match(own.message, /；编写没有得到回答的 1 条（01）重新编写。/);
  // No answer again. The others are verified for the delivery without it, and it is not written in between.
  await next(state, '编写 01', gates(t.run), false, fact);
  stopCase(state, '01', fact);
  const written = briefs().length, others = await reopen(state, open(), undefined, gates(t.run));
  assert.deepEqual([c.stage, c.excluded, c.next_round, c.unwritten_rounds, briefs().length, others.queued, state.volume], ['excluded', '编写没有交回结果，也没有留下新的自动化用例', undefined, undefined, written, 0, { n: 1 }]);
  await returned(join(dirname(state.plan_dir), 'returns-1'), state.cases.filter((one) => one !== c).map((one) => ({ item: one.autoid, verdict: 'pass' })));
  const up = await takeUp(state, open(), gates(t.run)), args = briefs().at(-1)!;
  assert.deepEqual([up.actions.map((action) => action.label), briefs().length, c.stage, c.stop_kind, c.stopped, c.excluded, c.prior?.length, c.device_rounds, c.unwritten_rounds], [['编写 01'], written + 1, 'writing', undefined, undefined, undefined, 1, 1, undefined], up.message);
  assert.deepEqual([flagOf(args, '--note'), flagOf(args, '--round'), flagOf(args, '--prior-returns'), readFileSync(plan, 'utf8')], [kept.carry, '2', 'returns-1', '{"plan":"01 the draft that was sent back"}']);
  assert.ok(!t.calls.some((call) => call.tool === 'case-compile/carry-plans.ts' && existsSync(join(flagOf(call.args, '--source-plans')!, '01.json')) && flagOf(call.args, '--target') === state.plan_dir), 'its draft is no finished plan');
});

// A renewal with new manuals tells the recomposer what has changed (recomposeAgain). After one call without an answer the next one was not told.
test('what a recomposer was told is told to the next one after a call that brought no answer, in the next round, when the others have ended and after a renewal, and to no writer', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'fail' }, { item: b, verdict: 'pass' }, { item: c, verdict: 'pass' }]), c = state.cases[1]!, told = 'A synthetic note: change what is named and keep the rest';
  const notes = (role: string) => t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts' && flagOf(call.args, '--role') === role && flagOf(call.args, '--case') === c.autoid).map((call) => flagOf(call.args, '--note'));
  const open = () => (state.open === undefined ? OPENED : JSON.parse(readFileSync(state.open, 'utf8')) as Record<string, unknown>), silent = () => { stopCase(state, '01', '重组 01 的子代理没有交回结果'); assert.equal(c.stop_kind, 'recompose_unanswered'); };
  Object.assign(c, { stage: 'queued', carry: told, record_accepted: false }); state.cases[0]!.stage = 'ready'; state.width = 6;
  await resume(state, gates(t.run));
  silent();
  await reopen(state, open(), undefined, gates(t.run));
  assert.deepEqual([c.stage, c.next_round, notes('recompose')], ['excluded', true, [told]], 'the round goes on without it');
  await rework(state, open(), 'returns-1', undefined, gates(t.run));
  assert.deepEqual([c.stage, state.cases[0]!.stage, notes('recompose')], ['recomposing', 'writing', [told, told]], 'both are in one next round');
  // Taken up when the others have ended it is told so too.
  Object.assign(state.cases[0]!, { stage: 'ready' }); silent();
  for (const one of [state.cases[0]!, state.cases[2]!]) Object.assign(one, { passed_in: 'returns-1', whole: true });
  Object.assign(c, { stage: 'excluded', excluded: '用例重组没有得到模型的回答' }); await returned(join(dirname(state.plan_dir), 'returns-1'), [{ item: state.cases[0]!.autoid, verdict: 'pass' }, { item: state.cases[2]!.autoid, verdict: 'pass' }]);
  await takeUp(state, open(), gates(t.run));
  assert.deepEqual([c.stage, notes('recompose')], ['recomposing', [told, told, told]]);
  // And so where the pack changes meanwhile, whether the call had ended without an answer or was still under way.
  silent();
  for (const n of [4, 5]) { await renew(state, open(), {}, gates(t.run)); assert.deepEqual([c.stage, notes('recompose')], ['recomposing', Array.from({ length: n }, () => told)]); }

  // Once the Hub has its record, what the recomposer was told is no word for a writer.
  await world(1);
  const hub = tools((tool) => (tool === 'submit-records.ts' ? recordAnswer([['n/r00', 'satisfied']]) : undefined)), fresh = await initState('recompose-run', 'plan-run', OPEN, 'synthetic-model'), [one] = fresh.cases as [CaseState];
  Object.assign(one, { stage: 'recomposing', carry: told, taken_up: true, attempts: { recompose: 1, write: 0 } }); await writeFile(join('records', '00.json'), '{}');
  await next(fresh, '重组 00', gates(hub.run));
  const brief = hub.calls.find((call) => call.tool === 'case-compile/task-brief.ts' && flagOf(call.args, '--role') === 'write')!;
  assert.deepEqual([one.stage, flagOf(brief.args, '--note'), one.taken_up], ['writing', undefined, undefined]);
});

test('the plan of a case whose auditor never answered is audited when the others have ended: as its writer handed it in, or along with the finished ones where a renewal took it along or no draft is kept', async () => {
  const { state, t, ids, open } = await notJudged(4), sent = (k: string) => `{"plan":"${k} waits for its audit"}`, draft = JSON.stringify({ schema: 'plan-ir@1', handling: 'handled', steps: [] });
  for (const c of state.cases.slice(1)) {
    Object.assign(c, { stage: 'excluded', stop_kind: 'audit_unanswered', stopped: `审计 ${c.k} 的子代理没有交回结果`, excluded: '写好的自动化用例没有得到独立审核的回答', attempts: { recompose: 1, write: 1 } });
    await writeFile(join('cases', c.k, 'plan', `${c.k}.json`), sent(c.k));
    // The draft of the second one is older than the plan that the renewal took along.
    if (c.k !== '03') { await mkdir(join('cases', c.k, 'source'), { recursive: true }); await writeFile(join('cases', c.k, 'source', `${c.k}.json`), draft); }
  }
  state.cases[2]!.taken_along = true;
  await returned('returns-1', [{ item: ids[0], verdict: 'pass' }]);
  const before = t.calls.length, step = await takeUp(state, open(), gates(t.run)), calls = t.calls.slice(before);
  assert.deepEqual(state.cases.map((c) => [c.stage === 'excluded', c.stop_kind, c.attempts.write]), Array(4).fill([false, undefined, 1]), step.message);
  assert.equal(calls.some((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write')), false, 'nobody writes them again');
  const carry = calls.find((call) => call.tool === 'case-compile/carry-plans.ts')!.args, taken = flagOf(carry, '--source-plans')!;
  assert.deepEqual(readdirSync(taken).sort().map((name) => readFileSync(join(taken, name), 'utf8')), [sent('02'), sent('03')]);
  assert.deepEqual(calls.filter((call) => call.tool === 'case-compile/check-plan.ts').map((call) => flagOf(call.args, '--file')), ['01', '02', '03'].map((k) => join('cases', k, 'plan', `${k}.json`)), 'every one of them is judged under the new run, also where the carry finds nothing to judge');
});

test('a compile whose cases 3.39 had left out with what the Hub could not judge takes them in again under the next pack, with their finished plans', async () => {
  const { state, t } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'pass' }, { item: c, verdict: 'pass' }]);
  // As 3.39.0 left them on 2026-12-23: the words of the Hub are the reason both of the stop and of leaving the case out, and no kind of stop is recorded.
  const said = `${BROKE}；${BROKE.replace('workbook_verified', 'dispatch_policy')}`, history = [{ plans: 'rework-2/prior-plans', returns: 'returns-0' }], left = state.cases.slice(1);
  for (const c of left) Object.assign(c, { stage: 'excluded', stopped: said, excluded: said, batch: 3, prior: history, ready_sha256: createHash('sha256').update(readFileSync(join('cases', c.k, 'ready', `${c.k}.json`))).digest('hex') });
  await renew(state, OPENED, {}, gates(t.run));
  assert.deepEqual(state.cases.map((c) => [c.stage, c.excluded, c.stopped, readFileSync(join('cases', c.k, 'ready', `${c.k}.json`), 'utf8')]), ['00', '01', '02'].map((k) => ['ready', undefined, undefined, `{"plan":"${k} carried"}`]));
  assert.equal(t.calls.some((call) => call.tool === 'case-compile/task-brief.ts'), false, 'nobody writes them again');
});

/**
 * The runs of a case on record, the last of them the round that is back. Each sends the devices `sends` and looks for one text, which was there or not. The finding of its analysis is complete unless `in_force` says otherwise
 * (`asked: false`: an earlier version of the pack made it), and `noted: false` leaves the analysis out. `silent`: the run came to no verdict. A run of an earlier round lies in a round folder of its own.
 */
const EXPECTED_STATE = '状态为 up';
interface RanOnce { sends?: string; seeks?: string; passes?: true; attribution?: Attribution; in_force?: string | null; asked?: false; noted?: false; silent?: true; /** What the device printed. */ shows?: string; /** What the plan reads, with its check. */ reads?: string }
const put = async (file: string, value: unknown): Promise<void> => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, typeof value === 'string' ? value : JSON.stringify(value)); };
/** What a run of the case leaves in the folder of its round: the plan that ran, the log and, where it failed, the note of its analysis. Gives the row of the returns. */
async function leaves(c: CaseState, round: string, { sends = 'widget on', seeks = 'state up', passes, attribution = 'target_side', shows = 'state down', in_force = shows, asked, noted, silent, reads = 'show widget' }: RanOnce): Promise<Record<string, unknown>> {
  const index = c.plan.index, returns = join(round, 'returns-1'), check = passes ? '#### Success Num 1: successed to find' : '#### Fail Num 1: fail to find', at = (line: string) => `2026-12-25 08:00:00 ${line}`, n = c.prior!.length + 1;
  await put(join(round, 'plans-1', `${index}.json`), { item: c.plan.item, handling: 'compiled', slots: { plan: [{ data: { steps: [{ object: 'dut0', method: 'cmd_config', args: [sends], keywords: {} }, { object: 'dut0', method: 'cmd', args: [reads], keywords: {} }], expects: [{ after: 2, text: seeks }] } }] } });
  await put(join(returns, c.k, 'log.txt'), ['#######   step2: ', `192.0.2.70 - sends command in config: ${sends}`, '#######   step3: ', `192.0.2.70 - sends command in enable: ${reads}`, `${check} ${seeks} in : `, reads, passes ? seeks : shows, '################# The failed check point num:   1   ####', `${check}: ${seeks}`].map(at).join('\n'));
  if (silent) return { item: c.autoid, verdict: 'inconc', log: join(c.k, 'log.txt'), sessions: {} };
  if (!passes && noted !== false) await put(join(round, 'notes', `${index}.json`), { round: n, cases: { [c.autoid]: { round: n, judged: '合成', remedy: '合成', attribution, ...(attribution === 'target_side' ? { defect_candidate: { repro: '合成复现', expected: EXPECTED_STATE, actual: shows, ...(asked === false ? {} : { in_force }) } } : {}) } } });
  return { item: c.autoid, verdict: passes ? 'pass' : 'fail', log: join(c.k, 'log.txt'), sessions: {} };
}
/** The plan run that the compile is at has a command tree to look for open switches in. It knows none of the commands of these plans, so there is nothing to compare one with. */
async function withTree({ plan_dir }: Pick<PipelineState, 'plan_dir'>): Promise<void> {
  const run = { ...JSON.parse(readFileSync(join(plan_dir, 'run.json'), 'utf8')), root: 'r'.repeat(64), command_policy: { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [], configuration_access: ['config'] } };
  await put(join(plan_dir, 'run.json'), run);
  await put(join(plan_dir, 'knowledge', 'nodes.jsonl'), [{ schema: 'run-knowledge@1', run: run.run, root: run.root, nodes: 1 }, { path: '/commands', children: [], entries: [] }].map((row) => JSON.stringify(row)).join('\n') + '\n');
}
async function onRecord(state: PipelineState, c: CaseState, runs: RanOnce[]): Promise<void> {
  await withTree(state);
  c.prior = [];
  for (const [n, run] of runs.entries()) {
    const last = n === runs.length - 1, round = last ? '.' : `round-${n + 1}`, returns = join(round, 'returns-1');
    if (!last && existsSync('open-compile.json')) await put(join(round, 'open-compile.json'), { build: OPENED.build });
    const row = await leaves(c, round, run);
    if (last) { const file = join(returns, 'index.json'), kept = JSON.parse(readFileSync(file, 'utf8')); kept.jobs[0].rows = kept.jobs[0].rows.map((one: { item: string }) => (one.item === c.autoid ? row : one)); await put(file, kept); }
    else { await put(join(returns, 'index.json'), { schema: 'device-returns@1', format: 3, run: `run_01mergeofround0${n + 1}`, jobs: [{ outcome: 'effective', rows: [row] }] }); state.plan_history = [...(state.plan_history ?? []), { run: `run_01planofround0${n + 1}`, dir: join(round, 'plan-run') }]; }
    if (!last && !run.passes && !run.silent) c.prior.push({ plans: join(round, 'prior-plans'), returns, notes: join(round, 'notes'), attribution: run.attribution ?? 'target_side' });
  }
}
/** The plan that these cases have now ran in the round that the compile is at, and is back. Gives what a rework is called with. */
async function comesBack(state: PipelineState, runs: Array<[CaseState, RanOnce]>): Promise<[Record<string, unknown>, string, string]> {
  const round = dirname(state.plan_dir), rows = [];
  await withTree(state);
  for (const [c, run] of runs) {
    const plan = readFileSync(join('cases', c.k, 'ready', `${c.plan.index}.json`), 'utf8'), sends = JSON.parse(plan).slots?.plan[0].data.steps[0].args[0];
    rows.push(await leaves(c, round, { sends, ...run }));
  }
  await put(join(round, 'returns-1', 'index.json'), { schema: 'device-returns@1', format: 3, run: `run_01mergeof${round}`, jobs: [{ outcome: 'effective', rows }] });
  return [writtenOpen(state), join(round, 'returns-1'), join(round, 'notes')];
}
const inRunOf = (state: PipelineState): string[] => state.cases.filter((c) => c.stage !== 'excluded' && c.passed_in === undefined && c.failed_in === undefined).map((c) => c.k);
/** What a case ends with whose plan ran so often. Nobody was asked of the plan itself, and there was nothing to compare it with, unless `more` says otherwise. */
const DEFECT = (runs: number, failed: number, returns: string, more: object = { not_compared: true, not_read: true }) => ({ expected: EXPECTED_STATE, actual: 'state down', in_force: 'state down', repro: '合成复现', runs, failed, returns, plan: join(dirname(returns), 'plans-1', '01.json'), ...more });
/** Case 01 failed in the round that is back, with these runs of it on record, and the others passed there. */
async function found(runs: RanOnce[] = [{}], others: Partial<Record<'00' | '02', RanOnce>> = {}) {
  const { state, t, uncarried } = await afterDevice(([a, b, c]) => [{ item: a, verdict: 'pass' }, { item: b, verdict: 'fail' }, { item: c, verdict: 'pass' }]), b = state.cases[1]!;
  await writeFile('open-compile.json', JSON.stringify(OPENED));
  await onRecord(state, b, runs);
  for (const [k, run] of Object.entries(others)) { const c = state.cases.find((one) => one.k === k)!, file = join('returns-1', 'index.json'), kept = JSON.parse(readFileSync(file, 'utf8')); c.prior ??= []; const row = await leaves(c, '.', run); kept.jobs[0].rows = kept.jobs[0].rows.map((one: { item: string }) => (one.item === c.autoid ? row : one)); await put(file, kept); }
  // What ran is the plan that the case has now.
  for (const k of ['01', ...Object.keys(others)]) for (const dir of ['ready', 'plan']) await writeFile(join('cases', k, dir, `${k}.json`), readFileSync(join('plans-1', `${k}.json`), 'utf8'));
  const plan = readFileSync(join('plans-1', '01.json'), 'utf8'), planOf = () => readFileSync(join('cases', '01', 'ready', '01.json'), 'utf8');
  /** The round is reworked, and each of these runs is that of the round that was opened then. */
  const play = async (...then: RanOnce[]) => { let step = await rework(state, OPENED, 'returns-1', 'notes', gates(t.run)); for (const run of then) step = await rework(state, ...await comesBack(state, [[b, run]]), gates(t.run)); return step; };
  const at = async () => { await writeFile('pipeline.json', JSON.stringify(state)); return (await positionOf({ state: 'pipeline.json', open: 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run' }, {})).state!; };
  /** The writers that were sent for it, by the note that each was given. */
  const written = (): Array<string | undefined> => t.calls.filter((call) => call.tool === 'case-compile/task-brief.ts' && call.args.includes('write') && call.args.includes(b.autoid)).map((call) => flagOf(call.args, '--note'));
  return { state, t, b, plan, planOf, play, at, written, uncarried };
}

test('a finding with all three quotes sends the plan to the devices again as it is, without a writer and without a round, and the third failure at the check ends the case', async () => {
  const { state, t, b, plan, planOf, play, at, written } = await found([{}], { '02': { attribution: 'producer_error' } }), c = state.cases[2]!;
  const first = await play();
  assert.deepEqual([b.stage, b.again, b.device_rounds, planOf(), first.carried, first.reworked, first.came], ['ready', {}, 1, plan, ['01'], ['02'], [{ what: 'runs_again', cases: someOf(1) }]]);
  assert.deepEqual([b.prior, c.stage], [[{ plans: join('rework-2', 'prior-plans'), returns: 'returns-1', notes: 'notes', attribution: 'target_side' }], 'writing'], 'the failure is in its history, and it goes with the cases that are written again');
  // The plan of another case is written meanwhile, and the round is not over with a pass of this one.
  await writeFile(join('cases', '02', 'ready', '02.json'), plan.replace('"doc:01"', '"doc:02"')); c.stage = 'ready';
  let back = await comesBack(state, [[b, { noted: false }], [c, { passes: true }]]);
  assert.deepEqual((({ returns, counts }) => [returns.rows.map((row) => [row.k, row.counted]), returns.all_passed, counts.runs_again])(await at()), [[['01', true]], false, 1], 'the program counts the failure by itself, and no analyst is sent for it');
  const second = await rework(state, ...back, gates(t.run));
  assert.deepEqual([b.stage, b.again, b.device_rounds, second.reworked, second.carried], ['ready', {}, 1, [], ['01']]);
  back = await comesBack(state, [[b, { noted: false }]]);
  const third = await rework(state, ...back, gates(t.run));
  assert.deepEqual([b.excluded, b.again, b.device_defect, b.device_rounds, written()], [CLOSING.device_defect, undefined, DEFECT(3, 3, 'returns-1'), 1, []]);
  assert.deepEqual([third.came![0], state.volume], [{ what: 'device_defects', cases: someOf(1) }, { n: 1 }], 'the others go to the run for delivery');
});

test('it is the same where the rounds of the case are used up, and where it is not complete the case goes to a writer as ever', async () => {
  const spent = await found(); spent.b.device_rounds = MAX_ROUNDS - 1;
  await spent.play();
  assert.deepEqual([spent.b.stage, spent.b.again, spent.b.device_rounds, spent.b.gave_up], ['ready', {}, MAX_ROUNDS, undefined]);
  await rework(spent.state, ...await comesBack(spent.state, [[spent.b, { attribution: 'producer_error', shows: 'state odd' }]]), gates(spent.t.run));
  assert.match(spent.b.excluded!, /^模型未找到解决方案：测试执行 3 轮仍未通过/, 'the plan is at fault, and no round is left to write it again');
  for (const [run, why] of [[{ in_force: null }, 'nothing shows the function at work'], [{ asked: false }, 'an earlier version of the pack made the analysis'], [{ attribution: 'transient' }, 'something that passes'], [{ noted: false }, 'no analysis']] as Array<[RanOnce, string]>) {
    const other = await found([run]);
    await other.play();
    assert.deepEqual([other.b.stage, other.b.again, other.written().length], ['writing', undefined, 1], why);
  }
});

test('what the four runs behind the finding say: all of them pass and the case has passed with this plan, or the device does it now and then', async () => {
  const once = await found(), last = await once.play({ passes: true }, { passes: true }, { passes: true }, { passes: true });
  assert.deepEqual([once.b.stage, once.b.again, once.b.device_passed, once.planOf(), once.written(), last.came![0], once.state.volume], ['ready', undefined, true, once.plan, [], { what: 'passed_since', cases: someOf(1) }, { n: 1 }]);
  const twice = await found(), end = await twice.play({ passes: true }, { noted: false }, { passes: true }, { passes: true });
  assert.deepEqual([twice.b.excluded, twice.b.device_defect, end.came![0]!.what, twice.written()], [CLOSING.device_defect, DEFECT(5, 2, 'returns-1'), 'device_defects', []]);
});

test('a run that says nothing is made up for by another, up to eight runs in all, and then the case goes on by what they say', async () => {
  const silent = Array<RanOnce>(6).fill({ silent: true }), none = await found(), step = await none.play(...silent);
  assert.deepEqual([none.b.stage, none.b.again, none.b.unsettled_rounds, step.carried], ['ready', {}, undefined, ['01']], 'seven runs in all');
  await rework(none.state, ...await comesBack(none.state, [[none.b, { silent: true }]]), gates(none.t.run));
  assert.deepEqual([none.b.stage, none.b.again, none.b.prior!.map((run) => run.returns)], ['writing', undefined, ['returns-1']], 'one failure alone shows nothing: its writer is given the run that had the finding');
  // The runs were counted: the writer is not told that he may hand the plan in as it is, and it would not run again so.
  assert.equal(none.written()[0], 'Its plan failed in a run on the devices (verdict: fail), and nobody has changed it since');
  assert.deepEqual([none.b.prior!.at(-1)!.settled, flagOf(none.t.calls.findLast((call) => call.tool === 'case-compile/task-brief.ts')!.args, '--held')], [true, 'settled']);
  // With a pass among them the case has passed, although its last run said nothing.
  const one = await found(); await one.play({ passes: true }, ...silent);
  assert.deepEqual([one.b.stage, one.b.again, one.written(), one.state.volume], ['ready', undefined, [], { n: 1 }]);
});

test('an analysis of a later run that lays it on the plan sends the case to a writer with that run', async () => {
  const { state, b, play, written } = await found(), step = await play({ passes: true }, { attribution: 'producer_error', shows: 'state odd' });
  assert.deepEqual([b.stage, b.again, step.reworked, b.prior!.map((run) => run.attribution), written().length], ['writing', undefined, ['01'], ['target_side', 'producer_error'], 1]);
  assert.doesNotMatch(written()[0]!, /handed in as it is/);
  assert.equal(b.device_rounds, 1, 'the runs of a plan as it is use up no round'); assert.equal(state.volume, undefined);
});

test('the cases that end with the round are asked for the last question on their plans, and an answer that names a fault sends the case to a writer with that in the place of the finding', async () => {
  const due = async () => { const made = await found([{}, {}, {}]); return { ...made, asked: await askPlanFaults(made.state, made.t.run) }; }, one = await due();
  assert.deepEqual(one.asked.map(({ schema: _schema, ...rest }) => rest), [{ k: '01', autoid: one.b.autoid, title: '合成用例 01', prompt: `派发提示 plan-fault ${one.b.autoid}`, subagent_type: 'case-compile:plan-fault-reader' }]);
  const task = one.t.calls.find((call) => call.tool === 'case-compile/task-brief.ts')!.args;
  assert.deepEqual([flagOf(task, '--brief'), flagOf(task, '--run'), flagOf(task, '--task-file')], ['returns-1', 'plan-run', join('tasks', 'plan-fault', '01-3.md')], 'the last run that failed is told');
  // The step by the name that the task shows, and lines that stand in the plan or in what came back.
  assert.equal((await keepPlanFault(one.state, '01', { step: 'step 1', lines: ['dut0.cmd_config: widget on', 'no such line'], why: 'synthetic: the setting comes too late', root_cause: '设置下发得太晚。' })).step, '1');
  assert.deepEqual([await askPlanFaults(one.state, one.t.run), (await one.play()).reworked], [[], ['01']]);
  assert.deepEqual([one.b.stage, one.b.again, one.b.prior!.at(-1)], ['writing', undefined, { plans: join(dirname(one.state.plan_dir), 'prior-plans'), returns: 'returns-1', notes: join('cases', '01', 'plan-fault'), attribution: 'producer_error' }]);
  const kept = JSON.parse(readFileSync(join('cases', '01', 'plan-fault', '01.json'), 'utf8')).cases[one.b.autoid];
  assert.deepEqual([kept.cause, kept.root_cause, kept.evidence, kept.attribution, kept.round], ['synthetic: the setting comes too late', '设置下发得太晚。', 'dut0.cmd_config: widget on', 'producer_error', 3]);
  assert.match(one.written()[0]!, /\. The plan was found to have a fault of its own, which is told below with its last run$/, 'another plan is asked for');
  // No fault, a step that the plan does not have, and lines that stand nowhere: the case ends.
  for (const [answer, named, why] of [[{ step: null, lines: [], why: 'synthetic: the author expects otherwise', root_cause: '' }, undefined, 'no fault'], [{ step: '9', lines: ['widget on'], why: '', root_cause: '' }, '9', 'no such step'], [{ step: '1', lines: ['widget off'], why: '', root_cause: '' }, '1', 'no such line']] as const) {
    const none = await due(), first = await keepPlanFault(none.state, '01', answer, false);
    // One that names a fault for which nothing is found is asked for once more, and until then nothing is kept of it.
    assert.deepEqual([first.kept, first.unfound !== undefined, (await askPlanFaults(none.state, none.t.run)).length], named === undefined ? [true, false, 0] : [false, true, 1], why);
    if (named !== undefined) assert.deepEqual(await keepPlanFault(none.state, '01', answer), { k: '01', autoid: none.b.autoid, kept: true, named });
    await none.play();
    assert.deepEqual([none.b.excluded, none.b.device_defect], [CLOSING.device_defect, DEFECT(3, 3, 'returns-1', { not_compared: true, ...(named === undefined ? {} : { named_fault: named }) })], why);
  }
  // With no round left the case ends without a solution. A sentence with words of the compile's own workings is none for the user.
  const spent = await due(); spent.b.device_rounds = 2;
  await keepPlanFault(spent.state, '01', { step: '1', lines: ['widget on'], why: 'synthetic', root_cause: '计划里的断言写错了。' });
  await spent.play();
  assert.match(spent.b.excluded!, /^模型未找到解决方案：/);
  assert.equal(JSON.parse(readFileSync(join('cases', '01', 'plan-fault', 'answers.json'), 'utf8'))[0].root_cause, '自动化用例有错，没有改好。');
});

test('while a passed plan of the same kind sets a switch that the plan lacks, the failure goes to a writer as ever; what the user has written since comes first too', async () => {
  const SWITCH: RanOnce = { sends: 'gadget extra on\nwidget on', passes: true, reads: 'show widget log', seeks: 'rule hit' };
  const lacking = async (runs: RanOnce[], own: RanOnce = SWITCH) => {
    const made = await found(runs, { '00': own });
    await put(join('plan-run', 'sources', 'profile.json'), { allowed: ['cmd', 'cmd_config'].map((method) => ({ object: 'dut0', method, parameters: { cmd: 'device_cli' } })) });
    // A tree is kept by its run and its root for as long as the process lives.
    const run = { ...JSON.parse(readFileSync(join('plan-run', 'run.json'), 'utf8')), root: 'e'.repeat(64) }, paths = ['widget', 'widget/on', 'gadget', 'gadget/extra', 'gadget/extra/on', 'show', 'show/widget', 'show/widget/log'], entry = (path: string) => ({ kind: 'definition', data: { words: path.split('/'), signatures: [{ params: [], access: { name: path.startsWith('show') ? 'read' : 'config' } }] } });
    await put(join('plan-run', 'run.json'), run);
    await put(join('plan-run', 'knowledge', 'nodes.jsonl'), [{ schema: 'run-knowledge@1', run: run.run, root: run.root, nodes: paths.length + 1 }, ...['', ...paths].map((path) => ({ path: ['/commands', path].filter(Boolean).join('/'), children: paths.filter((one) => one !== '' && dirname(one) === (path || '.')).map((one) => ({ name: one.split('/').at(-1), path: `/commands/${one}` })), entries: path && !['widget', 'gadget', 'gadget/extra', 'show'].includes(path) ? [entry(path)] : [] }))].map((row) => JSON.stringify(row)).join('\n') + '\n');
    for (const k of ['00', '01']) { const file = join('plan-run', 'items', `${k}.json`), item = JSON.parse(readFileSync(file, 'utf8')); item.fields.steps = [{ text: '打开widget窗口', expected: [EXPECTED_STATE] }]; await put(file, item); }
    return made;
  };
  for (const runs of [[{}], [{}, {}, {}]]) { const open = await lacking(runs); await open.play(); assert.deepEqual([open.b.stage, open.b.again, open.b.device_defect, open.b.prior!.at(-1)!.settled], ['writing', undefined, undefined, true], `${runs.length} failures`); assert.doesNotMatch(open.written()[0]!, /handed in as it is|switch|gadget/, 'neither an offer nor what the plan lacks'); }
  // Behind a run of all cases its writer may hand in the plan as it is: what another case left behind can have made it fail.
  const whole = await lacking([{}, {}]); whole.state.volume = { n: 1 }; whole.b.volume_fails = 1; await whole.play();
  assert.deepEqual([whole.b.stage, whole.b.prior!.at(-1)!.settled, whole.written().map((text) => /handed in as it is/.test(String(text)))], ['writing', undefined, [true]]);
  // The same with a passed plan that sets nothing more: there is something to compare with, and the plan lacks nothing.
  const none = await lacking([{}, {}, {}], { ...SWITCH, sends: 'widget on' }); await none.play();
  assert.deepEqual([none.b.excluded, none.b.device_defect], [CLOSING.device_defect, DEFECT(3, 3, 'returns-1', { not_read: true })]);

  const decided = await found([{}, {}, {}]);
  await writeFile('scope.md', `# 使用者原话，由主会话记录\n\n## 用例 ${decided.b.autoid}\n\n用户决定：间隔改用 60。\n`);
  await decided.play();
  assert.deepEqual([decided.b.stage, decided.b.device_defect], ['writing', undefined]);
  const ruled = await found(); ruledOn(ruled.b); await ruled.play();
  assert.deepEqual([ruled.b.excluded, ruled.b.again], [CLOSING.ruled_defect, undefined]);
});

test('what came of a plan that runs again as it is waits for the end of the round, a pass too, where the rest of the round is opened anew', async () => {
  const { state, t, b, play } = await found([{}], { '00': { attribution: 'producer_error' }, '02': { attribution: 'producer_error' } }), [a, , c] = state.cases as [CaseState, CaseState, CaseState];
  await play();
  a.stage = 'ready'; Object.assign(c, { stage: 'stopped', stop_kind: 'plan_refused', stopped: '合成', carry: 'synthetic' });
  await comesBack(state, [[b, { passes: true }]]);
  const round = dirname(state.plan_dir);
  await reopen(state, writtenOpen(state), undefined, gates(t.run));
  assert.deepEqual([inRunOf(state), b.failed_in, b.passed_in, b.again, state.cases[2]!.next_round], [['00'], join(round, 'returns-1'), undefined, {}, true]);
  assert.equal(flagOf(openCalls(t.calls).at(-1)!, '--exclude')!.split(',').includes(b.autoid), true, 'it does not run a second time in the round');
  await rework(state, ...await comesBack(state, [[a, { passes: true }]]), gates(t.run));
  assert.deepEqual([b.stage, b.again, b.failed_in, inRunOf(state)], ['ready', {}, undefined, ['01', '02']]);
});

test('in a run for delivery a finding is a failure like any other, and the count ends a case there at once where it had failed in a run of its own', async () => {
  const first = await found(); first.state.volume = { n: 1 };
  await first.play();
  assert.deepEqual([first.b.stage, first.b.again, first.b.volume_fails, first.state.volume, first.written()], ['ready', undefined, 1, { n: 2 }, []], 'once more, with its workbook');
  const { state, t, b, play } = await found([{}, { passes: true }, {}, { passes: true }, {}]), [a, , c] = state.cases as [CaseState, CaseState, CaseState];
  state.volume = { n: 1 };
  await play();
  assert.deepEqual([b.excluded, b.device_defect?.runs, b.device_defect?.failed, b.volume_fails, state.volume], [CLOSING.device_defect, 5, 3, undefined, { n: 2 }]);
  assert.deepEqual([a.stage, c.stage, flagOf(openCalls(t.calls).at(-1)!, '--exclude')], ['ready', 'ready', b.autoid]);
});

test('where the run of all cases is given up, the case whose third failure it had ends as a defect of the device and does not go back to the workbook it had passed in, as the others do', async () => {
  const { state, t, b, play } = await found([{}, {}, {}]), [a, , c] = state.cases as [CaseState, CaseState, CaseState];
  state.cases.forEach((row, at) => { row.batch = at === 2 ? 2 : 1; row.part = 3; });
  await mkdir('whole-plans');
  for (const row of state.cases) await writeFile(join('whole-plans', `${row.k}.json`), `{"plan":"${row.k} as it passed"}`);
  await returned('passed-1', [a, b].map((row) => ({ item: row.autoid, verdict: 'pass' }))); await returned('passed-2', [{ item: c.autoid, verdict: 'pass' }]);
  state.volume = { n: 3 }; state.whole = { n: 3, from: 1, apart: Object.fromEntries(state.cases.map((row) => [row.k, { passed_in: `passed-${row === c ? 2 : 1}`, plan: join('whole-plans', `${row.k}.json`), part: 3 }])), used: {}, missed: [], written: [] };
  const step = await play();
  assert.deepEqual([b.stage, b.excluded, b.device_defect?.failed, step.came!.map((fact) => fact.what)], ['excluded', CLOSING.device_defect, 3, ['device_defects', 'whole_failed']]);
  // The workbook that the case had passed in runs once more without it, and the other one is delivered as it passed.
  assert.deepEqual([a.stage, c.whole, state.whole!.result, flagOf(openCalls(t.calls).at(-1)!, '--exclude')], ['ready', true, 'failed', [b, c].map((row) => row.autoid).join(',')]);
});

// The review of 3.45.0 (2026-12-25): the run of all cases refused to begin, because the last run of such a case had said nothing.
test('the run of all cases begins with a case whose plan ran again and has passed, also where its last run said nothing', async () => {
  const { state, t, b, play } = await found(); state.cases.forEach((row, n) => { row.batch = n < 2 ? 1 : 2; });
  const step = await play({ passes: true }, ...Array<RanOnce>(6).fill({ silent: true }));
  assert.deepEqual([step.came!.map((fact) => fact.what), b.passed_in, state.volume], [['passed_since', 'all_passed'], join('rework-2', 'returns-1'), undefined]);
  const alone = JSON.stringify({ workbooks: [1, 2].map((batch) => ({ batches: [batch], seconds: null })), apart: [] });
  const whole = await openWhole(state, writtenOpen(state), gates(async (pack, tool, args, stdin) => (tool === 'whole-workbooks.ts' ? { code: 0, stdout: alone + '\n', stderr: '' } : t.run(pack, tool, args, stdin))));
  assert.deepEqual([whole.came?.[0]?.what, state.whole?.result, state.volume], ['whole_ended', 'none', { n: 1 }]);
});

/** The same tools, with every plan that is taken along checked again. `refuses`: what the self-check says against a plan. */
const checkedAgain = (run: RunTool, refuses: (plan: string) => Record<string, unknown> | undefined): RunTool => async (skill, tool, args, stdin) => {
  if (tool === 'check-plan.ts') { const said = refuses(readFileSync(flagOf(args, '--file')!, 'utf8')); return { code: said ? 65 : 0, stdout: JSON.stringify({ mode: 'plan', ok: !said, ...said }), stderr: '' }; }
  const out = await run(skill, tool, args, stdin);
  if (tool !== 'carry-plans.ts' || out.code !== 0) return out;
  const parsed = JSON.parse(out.stdout) as { carried: Array<{ fidelity?: string }> };
  for (const row of parsed.carried) row.fidelity = 'stripped';
  return { ...out, stdout: JSON.stringify(parsed) };
};
const CLOSED = '测试执行 3 轮仍未通过（最后一轮判定：未通过）', BY_HAND = '设备缺陷：同一份自动化用例执行 10 次，3 次没有转发。', usedUp = (words: string): string => `${CLOSING.authoring_failure}：${words}`;
/** A compile whose case 01 is out with this closing, and the renewal of it. */
async function closedCase(runs: RanOnce[], excluded: string, more: Partial<CaseState> = {}, tool = (run: RunTool): RunTool => run) {
  const made = await found(runs);
  Object.assign(made.b, { stage: 'excluded', excluded, ...more });
  const step = cameOf(await renew(made.state, OPENED, {}, gates(tool(made.t.run))));
  return { ...made, step, back: async (run: RanOnce) => rework(made.state, ...await comesBack(made.state, [[made.b, run], ...made.state.cases.filter((c) => c !== made.b && c.stage === 'ready' && c.passed_in === undefined).map((c): [CaseState, RanOnce] => { c.prior ??= []; return [c, { passes: true }]; })]), gates(made.t.run)) };
}
const OLD: RanOnce = { asked: false };

test('at a renewal the plan of a case that an earlier version had closed after an analysis laid its last failure on the device runs once as it is, and what the new analysis says decides', async () => {
  const used = { gave_up: CLOSED, device_rounds: 3 }, one = await closedCase([OLD, OLD, OLD], CLOSED, used);
  assert.deepEqual([one.b.stage, one.b.again, one.b.gave_up, one.planOf(), one.written(), one.step.runs_again], ['ready', { closed: { why: usedUp(CLOSED), gave_up: usedUp(CLOSED) }, spent: usedUp(CLOSED) }, undefined, one.plan, [], someOf(1)]);
  await one.back({});
  assert.deepEqual([one.b.excluded, one.b.device_defect?.runs, one.b.device_defect?.failed, one.written()], [CLOSING.device_defect, 4, 4, []], 'with all three quotes the older failures at the check count too');
  // Its rounds are used up: no writer gets it, and the closing stands.
  for (const [run, why] of [[{ in_force: null }, 'nothing shows the function at work'], [{ attribution: 'producer_error', shows: 'state odd' }, 'the plan is at fault'], [{ noted: false }, 'no analysis']] as Array<[RanOnce, string]>) {
    const other = await closedCase([OLD], CLOSED, used); await other.back(run);
    assert.deepEqual([other.b.stage, other.b.excluded, other.b.gave_up, other.b.again, other.written()], ['excluded', usedUp(CLOSED), usedUp(CLOSED), undefined, []], why);
  }
  const passes = await closedCase([OLD], CLOSED, used);
  for (const again of [true, true, true, false]) { await passes.back({ passes: true }); assert.equal(passes.b.again !== undefined, again); }
  assert.deepEqual([passes.b.stage, passes.b.device_passed, passes.planOf(), passes.written()], ['ready', true, passes.plan, []]);
});

test('one that somebody closed by hand as a defect runs once more with its plan, and goes to a writer only where a round is left and the new analysis finds the plan at fault', async () => {
  const byHand = await closedCase([OLD], BY_HAND, { device_rounds: 1 });
  assert.deepEqual([byHand.b.stage, byHand.b.again, byHand.planOf(), byHand.b.passed_before], ['ready', { closed: { why: BY_HAND } }, byHand.plan, undefined]);
  await byHand.back({ attribution: 'producer_error', shows: 'state odd' });
  assert.deepEqual([byHand.b.stage, byHand.b.again, byHand.written().length], ['writing', undefined, 1]);
});

// From the second review of 3.46.0 (2026-12-25), on a defect of a delivered compile that somebody had closed: behind the one new run the case was out for used up rounds, or went to a writer, and his words were gone.
test('a closing by hand stands with its words where the new run shows too little, whatever rounds are left, behind a rework as well as a renewal; so it does where the device had done it twice and does not do it again', async () => {
  for (const device_rounds of [1, 3]) for (const [run, why] of [[{ in_force: null }, 'nothing shows the function at work'], [{ noted: false }, 'no analysis'], [{ attribution: 'transient', shows: 'state odd' }, 'something outside the device'], [{ silent: true }, 'no conclusion']] as Array<[RanOnce, string]>) for (const by of ['rework', 'renewal']) {
    const { b, back, state, t, written } = await closedCase([OLD], BY_HAND, { device_rounds });
    for (let n = 1; b.again !== undefined && n < 9; n++) if (by === 'rework') await back(run); else { await comesBack(state, state.cases.filter((c) => c.stage === 'ready' && c.passed_in === undefined).map((c): [CaseState, RanOnce] => { c.prior ??= []; return [c, c === b ? run : { passes: true }]; })); await renew(state, writtenOpen(state), {}, gates(t.run)); }
    assert.deepEqual([b.stage, b.excluded, b.again, b.device_defect?.in_force, written()], ['excluded', BY_HAND, undefined, undefined, []], `${why}, ${device_rounds} rounds used, ${by}`);
  }
  // One failure with passes behind it is a pass, and two are not.
  for (const [runs, stage] of [[[OLD], 'ready'], [[OLD, OLD], 'excluded']] as Array<[RanOnce[], string]>) {
    const { b, back, written } = await closedCase(runs, BY_HAND, { device_rounds: 1 });
    for (let n = 1; b.again !== undefined && n < 9; n++) await back({ passes: true });
    assert.deepEqual([b.stage, b.excluded, b.device_defect?.runs, b.device_defect?.failed, written()], stage === 'ready' ? ['ready', undefined, undefined, undefined, []] : ['excluded', BY_HAND, 6, 2, []]);
  }
});

// From the fourth review of 3.46.0 (2026-12-25): the test environment was taken, and a defect that somebody had closed with its evidence was out as one whose run had not been sent.
test('the closing that a case had before an update stands where its extra run is not sent, or its plan gets no judgement, and the state says what kept it from running', async () => {
  const device_defect = { expected: '合成', actual: '合成', repro: '合成', runs: 10, failed: 3, returns: 'returns-1', plan: 'plans-1/01.json' };
  for (const [closing, more] of [[BY_HAND, { device_defect }], [CLOSED, { gave_up: CLOSED, device_rounds: 3 }]] as const) {
    const { b, state, t, written } = await closedCase([OLD], closing, structuredClone(more)), others = state.cases.filter((c) => c !== b), round = dirname(state.plan_dir);
    const back = await comesBack(state, others.map((c): [CaseState, RanOnce] => { c.prior ??= []; return [c, { passes: true }]; }));
    await put(join(round, 'returns-1-b2', 'index.json'), { schema: 'device-returns@1', jobs: [{ outcome: 'not_dispatched', ended: 'done', missing_facts: [{ fact: '合成：测试环境正被占用' }], rows: [] }] });
    await rework(state, { ...back[0], batches: [{ batch: 1, cases: others.map((c) => c.autoid) }, { batch: 2, cases: [b.autoid] }] }, back[1], back[2], gates(t.run));
    assert.deepEqual([b.stage, b.excluded, b.not_again, b.again, b.device_defect, written()], ['excluded', closing === CLOSED ? usedUp(CLOSED) : closing, 'not_sent', undefined, 'device_defect' in more ? device_defect : undefined, []]);
  }
  const held = await closedCase([OLD], BY_HAND, { device_rounds: 3 });
  Object.assign(held.b, { stage: 'stopped', stopped: '合成：没有判断', stop_kind: 'hub_unjudged' });
  await reopen(held.state, writtenOpen(held.state), undefined, gates(held.t.run));
  assert.deepEqual([held.b.stage, held.b.excluded, held.b.not_again, held.b.stop_kind], ['excluded', BY_HAND, 'hub_unjudged', undefined]);
});

test('what somebody closed as a defect with its rounds used up is run again for what that shows, and stays as he closed it where the runs do not settle it, with their number and without a writer', async () => {
  const used = { gave_up: BY_HAND, device_rounds: 3 }, one = await closedCase([OLD, OLD], BY_HAND, used);
  assert.deepEqual(one.b.again, { closed: { why: BY_HAND, gave_up: BY_HAND }, spent: BY_HAND });
  await one.back({ attribution: 'producer_error', shows: 'state odd' });
  assert.deepEqual([one.b.stage, one.b.excluded, one.b.gave_up, one.b.device_defect?.runs, one.b.device_defect?.failed, one.written()], ['excluded', BY_HAND, BY_HAND, 2, 2, []]);
  const shown = await closedCase([OLD, OLD], BY_HAND, used); await shown.back({});
  assert.deepEqual([shown.b.excluded, shown.b.gave_up, shown.b.device_defect?.failed, typeof shown.b.device_defect?.in_force, shown.written()], [CLOSING.device_defect, undefined, 3, 'string', []]);
});

// Two cases of 25344 on 2026-12-24: the recomposition had marked them by the title of the mind map, and an earlier version took the mark for the word of a specification.
test('a closing as not supported stands through a renewal where what is on record shows it, and else the case runs again as one that an earlier version had closed after such an analysis', async () => {
  const { unsupported } = CLOSING, used = { device_rounds: 3 }, spent = `${CLOSING.authoring_failure}：测试执行 3 轮仍未通过（最后一轮判定：未通过）`, bare = await closedCase([OLD, OLD], unsupported, used);
  assert.deepEqual([bare.b.stage, bare.b.again, bare.planOf(), bare.written(), bare.step.runs_again], ['ready', { closed: { why: spent, gave_up: spent }, spent }, bare.plan, [], someOf(1)]);
  await bare.back({});
  assert.deepEqual([bare.b.excluded, bare.b.device_defect?.failed, bare.written()], [CLOSING.device_defect, 3, []]);
  const other = await closedCase([OLD], unsupported, used); await other.back({ attribution: 'producer_error', shows: 'state odd' });
  assert.deepEqual([other.b.stage, other.b.excluded, other.b.gave_up, other.written()], ['excluded', spent, spent, []], 'the closing that nothing shows does not come back');
  assert.deepEqual((await closedCase([OLD], unsupported, { device_rounds: 1 })).b.again, {}, 'with rounds left it is a case like any other');
  // The mark has the sentence of a specification, or the analysis has the line of the manual and the one of the device.
  for (const row of [{ missing: '合成', specification_unsupported: true }, { missing: '合成', specification_unsupported: true, source_ref: `src:${'a'.repeat(64)}`, quote: '合成规格书的一句。' }]) {
    const marked = await found([OLD]); Object.assign(marked.b, { stage: 'excluded', excluded: unsupported, ...used });
    await mkdir(marked.state.records_dir, { recursive: true }); await writeFile(join(marked.state.records_dir, `${marked.b.recompose.index}.json`), JSON.stringify({ open_issues: [row] }));
    await renew(marked.state, OPENED, {}, gates(marked.t.run));
    assert.equal(marked.b.stage, 'quote' in row ? 'excluded' : 'ready', JSON.stringify(row));
  }
});

// 25344 on 2026-12-25: the later plans of five cases had gone around what the device failed at, and somebody closed the cases. A renewal brought them back with those plans, which would have passed again. The second review of 3.46.0 found a case
// closed for another reason than the one for which its older plan had failed.
test('where a case has gone to the devices with another plan since its last failure the closing stands and nothing runs, whatever its words are; a decision of the user brings the case back, and so does taking the plan out of its folder', async () => {
  const words = '测试执行 3 轮未通过（最后一轮判定：未通过）；后来通过的那一份没有测到这一点', LATER: RanOnce = { sends: 'widget cache on', passes: true };
  // Whoever closed it knew of the later plan, and what he found can be something else than what the older one failed at.
  for (const [closing, more, why] of [[words, { gave_up: words, device_rounds: 3 }, usedUp(words)], [BY_HAND, { device_rounds: 3 }, BY_HAND], [BY_HAND, { device_rounds: 1 }, BY_HAND]] as const) {
    const one = await closedCase([OLD, OLD, LATER], closing, more);
    for (const step of [one.step, cameOf(await renew(one.state, writtenOpen(one.state), {}, gates(one.t.run)))]) assert.deepEqual([one.b.stage, one.b.excluded, one.b.again, one.written(), step.runs_again], ['excluded', why, undefined, [], undefined]);
  }
  // The very plan that had failed passed later: it is the one that the closing speaks of.
  const same = await closedCase([OLD, { passes: true }], BY_HAND, { device_rounds: 3 });
  assert.deepEqual([same.b.stage, same.b.again, same.planOf()], ['ready', { closed: { why: BY_HAND }, spent: BY_HAND }, same.plan]);
  // Somebody says which plan counts by putting it back into the folder of the case: it runs to its third failure, and the pass of the later one is no matter.
  for (const [closing, more] of [[words, { gave_up: words, device_rounds: 3 }], [BY_HAND, { device_rounds: 3 }]] as const) {
    const put_back = await found([OLD, LATER]), failed = readFileSync(join('round-1', 'plans-1', '01.json'), 'utf8');
    Object.assign(put_back.b, { stage: 'excluded', excluded: closing, ...more });
    // Each plan names the record it was written from, and the checks take the one that the Hub has accepted since.
    const of = (text: string, record: string): string => { const plan = JSON.parse(text); plan.slots.plan[0].data.recomposition = { receipt: 'rec:' + record.repeat(64), record_sha256: record.repeat(64), slots: [] }; return JSON.stringify(plan); };
    for (const file of [join('round-1', 'plans-1', '01.json'), join('cases', '01', 'ready', '01.json')]) await writeFile(file, of(failed, 'a'));
    await writeFile(join('plans-1', '01.json'), of(readFileSync(join('plans-1', '01.json'), 'utf8'), 'b'));
    const step = cameOf(await renew(put_back.state, OPENED, {}, gates(put_back.t.run))), back = async (run: RanOnce) => rework(put_back.state, ...await comesBack(put_back.state, [[put_back.b, run]]), gates(put_back.t.run));
    assert.deepEqual([put_back.b.stage, put_back.b.again !== undefined, JSON.stringify(JSON.parse(put_back.planOf())), step.runs_again, step.closing_stands], ['ready', true, of(failed, 'b'), someOf(1), undefined]);
    for (const c of put_back.state.cases) if (c !== put_back.b) c.passed_in = 'returns-1';
    await back({}); await back({ noted: false });
    assert.deepEqual([put_back.b.excluded, put_back.b.device_defect?.runs, put_back.b.device_defect?.failed, put_back.written()], [CLOSING.device_defect, 3, 3, []]);
  }
  // The user had decided that the later plan does not count, and no failure was one of the device.
  const held = await closedCase([{ attribution: 'producer_error' }, LATER], words, { gave_up: words, device_rounds: 3 });
  for (const step of [held.step, cameOf(await renew(held.state, writtenOpen(held.state), {}, gates(held.t.run)))]) assert.deepEqual([held.b.stage, held.b.excluded, held.b.gave_up, held.b.again, held.written(), step.runs_again, step.closing_stands], ['excluded', usedUp(words), usedUp(words), undefined, [], undefined, someOf(1)]);
  await writeFile('scope.md', `# 使用者原话，由主会话记录\n\n## 用例 ${held.b.autoid}\n\n用户决定：再编写一次。\n`);
  await renew(held.state, writtenOpen(held.state), {}, gates(held.t.run));
  assert.notEqual(held.b.stage, 'excluded', 'a decision of the user brings it back');
  // Nothing is left then that could pass again.
  const gone = await found([{ attribution: 'producer_error' }, LATER]); Object.assign(gone.b, { stage: 'excluded', excluded: words, gave_up: words, device_rounds: 3 });
  for (const part of ['ready', 'plan']) renameSync(join('cases', '01', part), join('cases', '01', `${part}-before`));
  await renew(gone.state, OPENED, {}, gates(gone.t.run));
  assert.deepEqual([gone.b.stage, gone.b.device_rounds, gone.written().length, gone.b.passes_off, held.b.passes_off], ['writing', undefined, 1, ['returns-1'], undefined], 'and its writer is not told of the run in which that plan passed');
});

// Read by the coordinator of 3.46.0 on 2026-12-25: the rounds in which the later plan had run counted as runs of the older one, and it was not sent again after two failures.
test('the rounds in which another plan ran are none of the runs of this one: it runs again as if they had not been, and its third failure ends the case', async () => {
  const OTHER: RanOnce = { sends: 'widget cache on', passes: true }, { b, back, written } = await closedCase([OLD, ...Array<RanOnce>(6).fill(OTHER), OLD], BY_HAND, { device_rounds: 1 });
  await back({ passes: true });
  assert.deepEqual([b.stage, b.again !== undefined], ['ready', true], 'it went to the devices three times, and the case nine times');
  await back({});
  assert.deepEqual([b.excluded, b.device_defect?.runs, b.device_defect?.failed, written()], [CLOSING.device_defect, 4, 3, []]);
});

test('where the plan of such a case cannot run the closing stands, nobody writes for it, and the state says what kept it', async () => {
  const problem = { problems: [{ code: 'synthetic_rule', pointer: '/steps/0', message: 'synthetic: a rule that is newer than the plan' }] };
  for (const [closing, more] of [[CLOSED, { gave_up: CLOSED, device_rounds: 3 }], [BY_HAND, { device_defect: { expected: '合成', actual: '合成', repro: '合成', runs: 10, failed: 3, returns: 'returns-1', plan: 'plans-1/01.json' } }]] as const) {
    const { b, step, written } = await closedCase([OLD], closing, structuredClone(more), (run) => checkedAgain(run, (plan) => (plan.includes('widget on') ? problem : undefined)));
    assert.deepEqual([b.stage, b.excluded, b.not_again, b.again, b.gave_up, b.device_defect, written(), step.runs_again, step.closing_stands], ['excluded', closing === CLOSED ? usedUp(CLOSED) : closing, 'plan_refused', undefined, 'gave_up' in more ? usedUp(CLOSED) : undefined, 'device_defect' in more ? more.device_defect : undefined, [], undefined, someOf(1)]);
  }
});

test('what this version closed with all three quotes stays out through a renewal, and so does what the user has ruled; a decision of the user, or an analysis that had laid the last failure on the plan, sends the case to a writer as ever', async () => {
  const defect = DEFECT(3, 3, 'returns-1'), stays = await closedCase([{}, {}, {}], CLOSING.device_defect, { device_defect: defect });
  assert.deepEqual([stays.b.stage, stays.b.excluded, stays.b.device_defect, stays.step.runs_again], ['excluded', CLOSING.device_defect, defect, undefined]);
  const plan = await closedCase([{ attribution: 'producer_error' }], CLOSED, { gave_up: CLOSED, device_rounds: 3 });
  assert.deepEqual([plan.b.stage, plan.b.again, plan.written().length], ['writing', undefined, 1]);
  const ruled = await found([OLD]); Object.assign(ruled.b, { stage: 'excluded', excluded: CLOSING.ruled_defect, defect_ruled: ['as reported for 01'] }); ruledOn(ruled.b);
  await renew(ruled.state, OPENED, {}, gates(ruled.t.run));
  assert.deepEqual([ruled.b.excluded, ruled.b.again], [CLOSING.ruled_defect, undefined]);
  const decided = await found([OLD]); Object.assign(decided.b, { stage: 'excluded', excluded: BY_HAND });
  await writeFile('scope.md', `# 使用者原话，由主会话记录\n\n## 用例 ${decided.b.autoid}\n\n用户决定：关掉缓存再测。\n`);
  await renew(decided.state, OPENED, {}, gates(decided.t.run));
  assert.deepEqual([decided.b.stage, decided.b.again, decided.written().length], ['writing', undefined, 1]);
});

test('a renewal in the middle of it counts what is back as a rework would, and loses nothing of what is still to come', async () => {
  const { state, t, b, plan, planOf, play, written } = await found(); await play();
  // Nothing of the round is back.
  await renew(state, writtenOpen(state), {}, gates(t.run));
  assert.deepEqual([b.stage, b.again, planOf(), b.passed_before], ['ready', {}, plan, undefined]);
  await comesBack(state, [[b, { noted: false }]]);
  const second = cameOf(await renew(state, writtenOpen(state), {}, gates(t.run)));
  assert.deepEqual([b.stage, b.again, second.runs_again, second.rewritten, b.prior!.length], ['ready', {}, someOf(1), undefined, 2]);
  // A pass is not the end of it either: the plan runs in this round, and does not wait for the run for delivery.
  await comesBack(state, [[b, { passes: true }]]);
  await renew(state, writtenOpen(state), {}, gates(t.run));
  assert.deepEqual([b.stage, b.again, b.passed_before, inRunOf(state).includes('01')], ['ready', {}, undefined, true]);
  await comesBack(state, [[b, { noted: false }]]);
  const last = cameOf(await renew(state, writtenOpen(state), {}, gates(t.run)));
  assert.deepEqual([b.excluded, b.device_defect?.runs, b.device_defect?.failed, last.defects, written()], [CLOSING.device_defect, 4, 3, someOf(1), []]);
});

// The review of 3.45.0 (2026-12-25): a start with new numbers of the same documents took the running confirmation out of the state.
test('a renewal for documents that say the same leaves a plan that runs again as it is, and what is due with the round, as it was', async () => {
  const { state, t, b, play } = await found(); await play();
  await comesBack(state, [[b, { noted: false }]]);
  const bound = async (dir: string, run = {}): Promise<void> => { await put(join(dir, 'run.json'), { ...JSON.parse(readFileSync(join(state.plan_dir, 'run.json'), 'utf8')), root: 'r'.repeat(64), pack: 'case-compile@0.0.0', ...run }); for (const slot of ['contract', 'profile']) await put(join(dir, 'sources', `${slot}.json`), {}); };
  const same: RunTool = async (skill, tool, args, stdin) => { const out = await t.run(skill, tool, args, stdin); if (tool === 'download-run.ts') await bound(flagOf(args, '--out')!, { run: flagOf(args, '--run') }); return out; };
  await bound(state.plan_dir);
  const step = await renew(state, writtenOpen(state), { documents: true }, gates(same));
  assert.deepEqual([step.kept, b.stage, b.again, state.plan_history!.length], [true, 'ready', {}, 1]);
});

// From the fourth review of 3.46.0 (2026-12-25): the task of one case could not be made, and no start of the compile came past it.
test('a case whose last question cannot be put ends as one that nobody has read, and is told apart', async () => {
  const { state, t, b, play } = await found([{}, {}, {}]), notMade: Array<{ k: string; autoid: string; title: string; why: string }> = [];
  const run: RunTool = async (skill, tool, args, stdin) => (tool === 'task-brief.ts' && args.includes('plan-fault') ? { code: 64, stdout: '', stderr: '合成：任务不能生成' } : t.run(skill, tool, args, stdin));
  assert.deepEqual([(await askPlanFaults(state, run, notMade)).length, notMade.map(({ k, why }) => [k, why.includes('合成：任务不能生成')])], [0, [['01', true]]]);
  await play();
  assert.deepEqual([b.excluded, b.device_defect?.not_read], [CLOSING.device_defect, true]);
});

/** One case alone in its compile, with these runs of it on record. `now`: a writer hands in another plan. */
async function alone(runs: RanOnce[]) {
  const { state, t } = await afterDevice(([a]) => [{ item: a, verdict: 'fail' }], { count: 1 }), b = state.cases[0]!;
  await writeFile('open-compile.json', JSON.stringify(OPENED));
  await onRecord(state, b, runs);
  for (const dir of ['ready', 'plan']) await writeFile(join('cases', '00', dir, '00.json'), readFileSync(join('plans-1', '00.json'), 'utf8'));
  return {
    state, t, b, back: async (run: RanOnce) => rework(state, ...await comesBack(state, [[b, run]]), gates(t.run)),
    now: async (sends: string) => { const plan = readFileSync(join('cases', '00', 'ready', '00.json'), 'utf8').replace(/widget [^"]*/, sends); for (const dir of ['ready', 'plan']) await writeFile(join('cases', '00', dir, '00.json'), plan); b.stage = 'ready'; },
    at: async () => { await writeFile('pipeline.json', JSON.stringify(state)); return (await positionOf({ state: 'pipeline.json', open: state.open ?? 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run' }, {})).state!; },
  };
}
// From the third review of 3.46.0 (2026-12-25): the mark stayed with the case. Position said that a run was still due, the rework that all had passed, and no launch came to an end; without a verdict one plan went to the devices more than a hundred times.
test('a plan runs again as it is only for as long as a run of it was laid on the device: another plan of a writer ends that, and a case that has the mark without such a run is one like any other', async () => {
  const problem = { problems: [{ code: 'synthetic_rule', pointer: '/steps/0', message: 'synthetic: a rule that is newer than the plan' }] };
  const { state, t, b, back, now, at } = await alone([{}]);
  await rework(state, OPENED, 'returns-1', 'notes', gates(t.run));
  assert.deepEqual([b.stage, b.again], ['ready', {}]);
  await renew(state, writtenOpen(state), {}, gates(checkedAgain(t.run, (plan) => (/widget on"/.test(plan) ? problem : undefined))));
  assert.deepEqual([b.stage, b.again], ['writing', undefined], 'the checks of a newer pack refuse the plan');
  await now('widget cache on'); await back({ passes: true });
  const { returns, counts } = await at();
  assert.deepEqual([b.stage, b.again, returns.all_passed, counts.runs_again], ['ready', undefined, true, undefined]);
  // As a state of before can have it.
  const lone = await alone([{ attribution: 'producer_error' }]); lone.b.again = {};
  await renew(lone.state, OPENED, {}, gates(lone.t.run));
  if (lone.b.stage !== 'ready') await lone.now('widget cache on');
  lone.b.again = {}; await lone.back({ passes: true });
  assert.deepEqual([lone.b.stage, lone.b.again, (await lone.at()).returns.all_passed], ['ready', undefined, true]);
});

test('the runs of a plan before do not decide on the one that a case has now: the first run of a plan written by a decision of the user comes to no verdict, and no defect ends the case', async () => {
  const { state, t, b, back, now } = await alone([{}, {}, {}]);
  await writeFile('scope.md', `# 使用者原话，由主会话记录\n\n## 用例 ${b.autoid}\n\n用户决定：间隔改用 60。\n`);
  await rework(state, OPENED, 'returns-1', 'notes', gates(t.run));
  assert.deepEqual([b.stage, b.told], ['writing', ['用户决定：间隔改用 60。']]);
  await now('widget second plan');
  assert.equal((await askPlanFaults(state, t.run)).length, 0, 'nobody is asked of the plan before');
  await back({ silent: true });
  assert.deepEqual([b.excluded, b.device_defect, readFileSync(join('cases', '00', 'ready', '00.json'), 'utf8').includes('widget second plan')], [undefined, undefined, true]);
});
