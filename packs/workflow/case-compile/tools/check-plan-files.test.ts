import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runCheckPlan } from './check-plan.ts';
import { next, type Gates, type PipelineState, type RunTool } from './pipeline.ts';
import { checkCommandTree } from '../functions/command-tree-steps.ts';
import { applyFidelityBriefs } from '../functions/fidelity-apply.ts';
import { buildFidelityBriefs } from '../functions/fidelity-brief.ts';
import { generateWorkbook } from '../functions/generate.ts';
import { resolvePlanWithRunDir } from '../functions/plan-ir.ts';
import { readSlots } from '../functions/slots.ts';
import { planDataOf } from '../functions/subject.ts';
import { EXPECTED_REF } from '../testing/blocks.ts';
import { caseGroup, frozenRun, writeDownload } from '../testing/frozen-run.ts';
import type { FlatCatalog } from '../testing/locked-tree.ts';
import { HOST_FOLDER, packageAnswers, WIRE } from '../testing/python-package.ts';
import { COUNT, HELPER, SCRIPT_HEADER, SERVER, scriptFixture } from '../testing/scripts.ts';
import { coreModel } from '../testing/workbook-model.ts';
import { purposeText } from '../functions/step-text.ts';

const python = spawnSync('python3', ['-c', '']).status === 0 ? false : 'no python3 here';
const FOLDER = join('cases', '00', 'plan'), FILE = join(FOLDER, '00.json'), PEER = `# 对端 "x" <&>\n${'x = 1\n'.repeat(500)}`;
const bench = (host: string, script: string, args: string, keywords: Record<string, number>) => ({ object: 'bench', method: 'launch', args: [host, script, args], keywords, description: '运行脚本' });
/** A plan with every text in it: three scripts and one file for a host. BESIDE and FILES are the same plan as a writer keeps it. */
const WHOLE = { schema: 'plan-ir@1', item: 'synthetic-case', handling: 'handled', text: '合成计划', scripts: [SERVER, HELPER, COUNT], expects: [{ after: 4, locator: { reference: EXPECTED_REF } }], steps: [
  bench('server0', 'answer.py', '18612', { background: 1, timeout: 60 }), { object: 'client', method: 'shell', args: [], keywords: {}, description: '写文件', file: { path: '/tmp/1_peer.py', content: PEER } },
  bench('client0', 'count.py', "3 'a, b'", { timeout: 5 }), { object: 'ORBIT_0', method: 'command', args: ['demo show'], keywords: {}, description: '查询' }] };
const BESIDE = { ...WHOLE, scripts: WHOLE.scripts.map(({ name, purpose }) => ({ name, purpose })), steps: WHOLE.steps.map((step) => ('file' in step ? { ...step, file: { path: '/tmp/1_peer.py', from: 'peer.py' } } : step)) };
const FILES = { 'answer.py': SERVER.program, 'helper.py': HELPER.program, 'count.py': COUNT.program, 'peer.py': PEER };

/** A work folder with a downloaded run whose executor runs scripts; put leaves a plan and the files beside it, and nothing else. */
async function inWork(use: (work: { f: ReturnType<typeof scriptFixture>; put: (plan: unknown, files?: Record<string, string>) => Promise<void>; check: () => Promise<{ code: number; stderr: string; said: { ok: boolean; disclosure?: string; advice?: string[]; problems: Array<{ code?: string; pointer: string; message: string }> } }> }) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'cc-plan-files-')), back = process.cwd(), f = scriptFixture(), docs = caseGroup({ contract: f.contractDoc, profile: f.profileDoc, manifest: f.inventory }, { leases: { now: '2026-10-23T02:00:00.000Z', entries: [] } });
  const run = frozenRun({ groups: [docs.group], sources: docs.sources, root: f.catalog.root, command_policy: f.catalog.policy, items: [{ id: 'synthetic-case', label: '合成', location: EXPECTED_REF, fields: f.fields }] });
  try {
    process.chdir(root);
    await writeDownload('plan-run', run, f.catalog as unknown as FlatCatalog, docs.objects); await mkdir(FOLDER, { recursive: true });
    await use({ f,
      put: async (plan, files = {}) => { await rm(FOLDER, { recursive: true }); await mkdir(FOLDER); for (const [name, text] of Object.entries(files)) await writeFile(join(FOLDER, name), text); await writeFile(FILE, JSON.stringify(plan, null, 2)); },
      check: async () => { const { code, stdout, stderr } = await runCheckPlan(['--file', FILE, '--run', 'plan-run']); return { code, stderr, said: JSON.parse(stdout) }; } });
  } finally { process.chdir(back); await rm(root, { recursive: true, force: true }); }
}
const kept = async (): Promise<number> => Object.keys((JSON.parse(await readFile(join('plan-run', 'check-plan-cache.json'), 'utf8')) as { entries: object }).entries).length;

test('the self-check of a plan with its texts beside it is that of the same plan with them inside', () => inWork(async ({ put, check }) => {
  await put(BESIDE, FILES);
  const beside = await check();
  assert.deepEqual([beside.code, beside.said.ok, beside.said.problems], [0, true, []], beside.stderr);
  await put(WHOLE);
  assert.deepEqual(await check(), beside);
  const all = await runCheckPlan(['--file', FOLDER, '--run', 'plan-run']);
  await put(BESIDE, FILES);
  assert.deepEqual([all.code, await runCheckPlan(['--file', FOLDER, '--run', 'plan-run'])], [0, all], 'a folder of plans is read the same way');
}));

test('a program beside the plan is compiled by the self-check', { skip: python }, () => inWork(async ({ put, check }) => {
  await put(BESIDE, { ...FILES, 'count.py': 'def f(:\n', 'peer.py': `${PEER}else:\n` });
  const { code, said } = await check();
  assert.deepEqual([code, said.problems.map((row) => [row.code, row.pointer])], [1, [['script_invalid', '/scripts/2'], ['host_file_syntax', '/steps/1/file/content']]]);
  assert.match(said.problems[0]!.message, /^count\.py: does not compile: .*SyntaxError/);
}));

test('a name that the package of its test host does not have is refused in a script, in one that another imports and in a file, with the host, as soon as the host has been read', { skip: python }, () => inWork(async ({ put, check }) => {
  const { structure, values } = packageAnswers('wire-4.1.0', WIRE), head = '# Read-only output of host host1 for "awk" (read 2026-12-24T00:00:00.000Z)\n# It shows the host as it is\n';
  const keep = (name: string, text: string) => writeFile(join('host-reads', `${name}.txt`), head + text), packages = (host: string) => keep(`python-${host}`, ` 1 0 lrwxrwxrwx 1 root root 9 Jan 1 2020 /usr/bin/python3 -> python3.8\n${HOST_FOLDER}: wire-4.1.0\n`);
  const told = async () => { const { code, said } = await check(); return [code, said.problems.map((row) => [row.code, row.pointer, row.message.split(';')[0]])]; };
  const texts = { ...FILES, 'helper.py': `import wire.events\n${HELPER.program}KIND = wire.events.Shut\n`, 'count.py': `from wire import Link\nLink(role='a', size=1)\n${COUNT.program}`, 'peer.py': `import wire\nwire.link.Link('a').flush()\n${PEER}` };
  await put(BESIDE, texts);
  assert.deepEqual(await told(), [0, []], 'no host was read');
  // What is compared with nothing is said beside the other checks.
  const open = async () => /Names not compared with the packages of the test hosts: .*$/.exec((await check()).said.disclosure ?? '')?.[0];
  assert.equal(await open(), 'Names not compared with the packages of the test hosts: those that helper.py takes from wire.events, count.py from wire, /tmp/1_peer.py from wire. The reads of the hosts do not settle them, or the script says itself where its modules come from.');
  await mkdir('host-reads'); await packages('server0');
  assert.deepEqual(await told(), [0, []], 'the names of its package were not read');
  assert.match((await open())!, /helper\.py takes from wire\.events on server0, count\.py from wire, /);
  await keep('names-wire-4.1.0', structure); await keep('names-wire-4.1.0-values', values);
  const helper = ['script_name_missing', '/scripts/1', 'helper.py, line 4: wire.events has no Shut in wire 4.1.0 on server0'];
  assert.deepEqual(await told(), [1, [helper]], 'answer.py imports it on server0, and what runs on client0 is not judged');
  await put({ ...BESIDE, steps: BESIDE.steps.map((step, i) => (i === 2 ? bench('client0', 'count.py', 'server0', { timeout: 5 }) : step)) }, texts);
  assert.deepEqual(await told(), [1, [helper]], 'a host that is an argument of a script is not the one it runs on');
  await put(BESIDE, texts); await packages('client0');
  assert.deepEqual(await told(), [1, [helper, ['script_name_missing', '/scripts/2', 'count.py, line 2: wire.link.Link takes no argument size in wire 4.1.0 on client0'], ['script_name_missing', '/steps/1/file/content', '/tmp/1_peer.py, line 2: wire.link.Link has no flush in wire 4.1.0 on client0']]]);
  assert.equal(await open(), undefined, 'all of them are');
  // A script that runs on two hosts is compared with each, and one that was not read is told beside the one that was.
  await rm(join('host-reads', 'python-client0.txt'));
  await put({ ...BESIDE, steps: [...BESIDE.steps, bench('server0', 'count.py', '1', { timeout: 5 })] }, { ...texts, 'count.py': `from wire import Link\nLink('a')\n${COUNT.program}` });
  assert.match((await open())!, /count\.py(?: takes)? from wire[,.]/);
  // What is open on both is told of neither host alone.
  await put({ ...BESIDE, steps: [...BESIDE.steps, bench('server0', 'count.py', '1', { timeout: 5 })] }, { ...texts, 'count.py': `import h9.events\nh9.events.Nope()\n${COUNT.program}` });
  assert.match((await open())!, /count\.py(?: takes)? from h9\.events[,.]/);
  await put(BESIDE, texts); await packages('client0');
  // Where Python gives no tree of a script that is said as what it is, and not as something that the reads do not settle.
  await put(BESIDE, { ...texts, 'count.py': 'import sys, json\nprint(1\n' });
  assert.doesNotMatch(await open() ?? '', /count\.py/);
  const path = process.env.PATH; process.env.PATH = join(process.cwd(), 'nowhere');
  try { await put(BESIDE, FILES); assert.match((await check()).said.disclosure!, /The names that the scripts take from packages of the test hosts were not compared: there is no python3 here to read the scripts\.$/); } finally { process.env.PATH = path; }
  // A python3 that is there and does not work says nothing of a script either.
  await mkdir('broken', { recursive: true }); await writeFile(join('broken', 'python3'), '#!/bin/sh\necho "Python was not found" >&2\nexit 9\n', { mode: 0o755 });
  process.env.PATH = `${join(process.cwd(), 'broken')}:${path}`;
  try { await put(BESIDE, FILES); assert.match((await check()).said.disclosure!, /The names that .*count\.py.* from packages of the test hosts were not compared: the python3 here did not read the scripts?\./); } finally { process.env.PATH = path; }
  // Neither is kept as the answer on this plan: with a python3 it is read.
  assert.doesNotMatch((await check()).said.disclosure!, /python3 here/);
  await put(BESIDE, texts);
  // Another Python may have other packages: the executor runs the scripts with python3, and a command of the plan runs a file.
  for (const [command, judged] of [['/usr/bin/python3 /tmp/1_peer.py', true], ['python3.9 /tmp/1_peer.py', false], ['/opt/own/bin/python3 /tmp/1_peer.py', false], ['PYTHONPATH=/tmp/own python3 /tmp/1_peer.py', false]] as const) {
    await put({ ...BESIDE, steps: [...BESIDE.steps, { object: 'client', method: 'shell', args: [command], keywords: {}, description: '运行' }] }, texts);
    assert.deepEqual((await check()).said.problems.filter((row) => row.code === 'script_name_missing').map((row) => row.pointer), ['/scripts/1', '/scripts/2', ...(judged ? ['/steps/1/file/content'] : [])], command);
    assert.equal(/1_peer\.py from wire\./.test(await open() ?? '') || /those that \/tmp\/1_peer\.py takes from wire\./.test(await open() ?? ''), !judged, command);
  }
  // What another script of the plan gives to a class of this one is there.
  for (const [given, codes] of [['', ['script_name_missing']], ['helper.Mine.extra = 1\n', []]] as const) {
    await put(BESIDE, { ...FILES, 'helper.py': `from wire.link import Link\n${HELPER.program}class Mine(Link):\n    def more(self): return self.extra\n`, 'answer.py': `${FILES['answer.py']}${given}` });
    assert.deepEqual((await check()).said.problems.map((row) => row.code), codes, given);
  }
  // It is told beside whatever else is wrong with the plan.
  await put({ ...BESIDE, steps: BESIDE.steps.slice(0, 3) }, texts);
  const { said } = await check();
  assert.ok(said.problems.some((row) => row.code !== 'script_name_missing') && said.problems.some((row) => row.code === 'script_name_missing'), JSON.stringify(said.problems));
}));

test('a file that is not there and one that is a link are told with their path, beside what else is wrong, and no such answer is kept', () => inWork(async ({ put, check }) => {
  await put(BESIDE, { 'helper.py': HELPER.program, 'answer.py': "import helper\nprint('2001:db8::1')\n" });
  await writeFile('elsewhere.py', "SECRET = 'outside'\n"); await symlink(join('..', '..', '..', 'elsewhere.py'), join(FOLDER, 'peer.py'));
  const { code, said, stderr } = await check();
  assert.deepEqual([code, said.problems.map((row) => [row.code, row.pointer, row.message.split(';')[0]])], [1, [
    ['script_invalid', '/scripts/2', `the program of "count.py" is not in the plan, and there is no file ${join(FOLDER, 'count.py')}`],
    ['host_file_invalid', '/steps/1/file', `the content of this file is not in the plan, and ${join(FOLDER, 'peer.py')} is a symbolic link`],
    ['forbidden_rfc3849_literal', '/scripts/0/program', 'RFC 3849 reserved address 2001:db8::1 is not allowed in model IR']]]);
  assert.ok(stderr.includes(`there is no file ${join(FOLDER, 'count.py')}`) && !stderr.includes('SECRET') && !JSON.stringify(said).includes('SECRET'), stderr);
  await put(BESIDE, FILES);
  assert.deepEqual([(await check()).code, await kept()], [0, 1]);
}));

test('where a text stands in the plan and another one in its file, the self-check passes the plan and says which one it took', () => inWork(async ({ put, check }) => {
  await put(WHOLE);
  const alone = await check();
  await writeFile(join(FOLDER, 'count.py'), 'print(2)\n');
  const line = `/scripts/2: program stands in the plan, and ${join(FOLDER, 'count.py')} holds another text. The one in the plan is taken`;
  for (const at of ['on a kept answer', 'once more']) {
    const { code, said } = await check();
    assert.deepEqual([code, said.ok, said.advice], [0, true, [line, ...alone.said.advice ?? []]], at);
  }
  await rm(join(FOLDER, 'count.py'));
  assert.deepEqual(await check(), alone, 'the hint is not kept with the answer');
}));

test('a file beside the plan that nothing in it names any more is told, and is no fault of the plan', () => inWork(async ({ put, check }) => {
  await put(BESIDE, FILES);
  const all = await check();
  await writeFile(join(FOLDER, 'old.py'), 'print(1)\n');
  const { code, said } = await check();
  assert.deepEqual([code, said.ok, said.advice], [0, true, [...all.said.advice ?? [], 'Nothing in the plan names old.py beside it, so it is not sent.']]);
}));

// The program adds steps to the plan it sends, and the auditor reads that one. The file of the writer has the draft, which was read as no plan at all: no compile ever had this line.
test('what an audit sends back names the steps by the numbers they have in the file of the writer', () => inWork(async ({ put }) => {
  const run: RunTool = async (_skill, tool, args) => tool === 'check-plan.ts' ? runCheckPlan(args) : tool === 'command-tree.ts' ? { code: 0, stderr: '', stdout: JSON.stringify(await checkCommandTree({ plans: FOLDER, run: 'plan-run' })) }
    : { code: 0, stderr: '', stdout: JSON.stringify(tool === 'fidelity-apply.ts' ? { ready: false, attention: [{ file: '00.json', state: '未确认', message: '合成：退回', english: 'step 6 passes on any answer, and step 1 shows nothing' }], rows: [] } : {}) };
  await put(BESIDE, FILES);
  const state: PipelineState = { schema: 'compile-pipeline@1', width: 1, model: 'synthetic-model', recompose_run: 'run_r', plan_run: 'run_synthetic', recompose_dir: 'recompose-run', plan_dir: 'plan-run', records_dir: 'records', judge: 'model',
    cases: [{ k: '00', autoid: 'SYN-BLOCK-1', title: '合成', recompose: { index: '00', item: 'n/r00' }, plan: { index: '00', item: 'synthetic-case' }, stage: 'writing', attempts: { recompose: 1, write: 1 }, record_accepted: true }] };
  const c = state.cases[0]!, told = /step 6 passes on any answer, and step 1 shows nothing\nIts numbers are those of the plan as it was sent: 6 is step 4 of your file\.$/;
  await next(state, '编写 00', { run, hub: '', token: '' } satisfies Gates);
  assert.match(c.carry!, told);
  // A renewal takes the finished plan along as it was sent. Its writer gets the draft again, which has the numbers of a draft.
  const sent = await resolvePlanWithRunDir(structuredClone(WHOLE) as unknown as Parameters<typeof resolvePlanWithRunDir>[0], 'plan-run');
  assert.ok(sent.ok);
  await put(sent.value);
  Object.assign(c, { stage: 'auditing', audits: 2, first_findings: 'step 6 passes on any answer, and step 1 shows nothing', carry: undefined, audit_note: undefined, audit_rewrite: undefined });
  await next(state, '审计 00', { run, hub: '', token: '' } satisfies Gates);
  assert.match(c.audit_note!, told);
}));

// Case 19 of one mind map came back twice for a scope that no plan could meet, and each time it counted as an attempt of its writer (2026-12-26).
test('a case whose scope the environment has no call for stops at its first plan, and one that a writer can mend goes back to a writer', () => inWork(async ({ put }) => {
  const missing = { ok: false, mode: 'plan', problems: [{ document: 'profile', code: 'missing_input', verdict: 'inconc', pointer: '/execution_contexts', message: 'no method for it' }] }, part = { segment: null, identity: { from_plan: true }, depth: 0, quote: 'x' };
  const run: RunTool = async (_skill, tool) => (tool === 'check-plan.ts' ? { code: 1, stderr: 'no method for it', stdout: JSON.stringify(missing) } : { code: 0, stderr: '', stdout: '{}' });
  const file = join('plan-run', 'run.json'), frozen = JSON.parse(await readFile(file, 'utf8'));
  for (const [record, stage, stop] of [[{ execution_parts: [{ ...part, atom_id: 'a1' }, { ...part, atom_id: 'a2', segment: { named: false } }] }, 'stopped', 'no_session'], [{ execution_context: part }, 'stopped', 'no_session'], [{}, 'accepted', undefined]] as const) {
    frozen.items[0].fields.recomposition = { receipt: `rec:${'9'.repeat(64)}`, record }; await writeFile(file, JSON.stringify(frozen)); await put(BESIDE, FILES);
    const state: PipelineState = { schema: 'compile-pipeline@1', width: 1, model: 'synthetic-model', recompose_run: 'run_r', plan_run: 'run_synthetic', recompose_dir: 'recompose-run', plan_dir: 'plan-run', records_dir: 'records', judge: 'model',
      cases: [{ k: '00', autoid: 'SYN-BLOCK-1', title: '合成', recompose: { index: '00', item: 'n/r00' }, plan: { index: '00', item: 'synthetic-case' }, stage: 'writing', attempts: { recompose: 1, write: 1 }, record_accepted: true }] };
    await next(state, '编写 00', { run, hub: '', token: '' } satisfies Gates);
    const c = state.cases[0]!;
    assert.deepEqual([c.stage, c.stop_kind], [stage, stop], JSON.stringify([record, c.stopped, c.carry]));
  }
}));

test('the workbook of a plan that was written with files is that of the same plan written inside, through the checks of the pipeline', () => inWork(async ({ f, put, check }) => {
  const run: RunTool = async (_skill, tool, args) => {
    const of = (name: string) => args[args.indexOf(name) + 1]!, ok = (value: unknown) => ({ code: 0, stdout: JSON.stringify(value), stderr: '' });
    if (tool === 'check-plan.ts') return runCheckPlan(args);
    if (tool === 'command-tree.ts') return ok(await checkCommandTree({ plans: of('--plans'), run: of('--run') }));
    if (tool === 'fidelity-brief.ts') return ok(await buildFidelityBriefs({ run: of('--run'), plans: of('--plans'), out: of('--out') }));
    assert.equal(tool, 'fidelity-apply.ts');
    return ok(await applyFidelityBriefs({ run: of('--run'), plans: of('--plans'), briefs: of('--briefs') }));
  };
  const made = async (): Promise<{ ready: unknown; workbook: Uint8Array }> => {
    const state: PipelineState = { schema: 'compile-pipeline@1', width: 1, model: 'synthetic-model', recompose_run: 'run_r', plan_run: 'run_synthetic', recompose_dir: 'recompose-run', plan_dir: 'plan-run', records_dir: 'records', judge: 'model',
      cases: [{ k: '00', autoid: 'SYN-BLOCK-1', title: '合成', recompose: { index: '00', item: 'n/r00' }, plan: { index: '00', item: 'synthetic-case' }, stage: 'writing', attempts: { recompose: 1, write: 1 }, record_accepted: true }] };
    await next(state, '编写 00', { run, hub: '', token: '' } satisfies Gates);
    assert.equal(state.cases[0]!.stage, 'ready', state.cases[0]!.stopped ?? state.cases[0]!.carry);
    assert.deepEqual(await readdir(FOLDER), ['00.json'], 'one file with everything in it');
    const ready: unknown = JSON.parse(await readFile(join('cases', '00', 'ready', '00.json'), 'utf8')), sent = await resolvePlanWithRunDir(ready, 'plan-run');
    assert.ok(sent.ok, JSON.stringify(sent));
    const slots = readSlots(planDataOf(sent.value)); assert.ok(slots.ok, JSON.stringify(slots));
    return { ready, workbook: generateWorkbook({ slots: slots.slots, fields: f.fields, contract: f.contract, profile: f.profile, plan_run: 'run_00000000000000000000000000', build: 'SYN_ORBIT_10_8_1' }) };
  };
  await put(WHOLE);
  const inside = await made();
  await rm(join('plan-run', 'check-plan-cache.json')); await put(BESIDE, FILES);
  assert.equal((await check()).code, 0);
  const beside = await made();
  assert.equal(await kept(), 1, 'the pipeline finds the answer of the writer\'s own check under the plan it puts in the place of the files');
  assert.deepEqual([beside.ready, inside.ready], [WHOLE, WHOLE]);
  assert.deepEqual(Buffer.from(beside.workbook), Buffer.from(inside.workbook));
  const model = coreModel(beside.workbook), sheet = model.sheets[1]!.rows.map((row) => row.cells.map((cell) => cell.text));
  assert.deepEqual(sheet, [SCRIPT_HEADER, ...[SERVER, HELPER, COUNT].map(({ name, purpose, program }) => ['SYN-BLOCK-1', name, purposeText(purpose, name), program])]);
  assert.ok(JSON.stringify(model.sheets[0]).includes('/tmp/1_peer.py.b64'), 'the host is sent the text of the file');
}));
