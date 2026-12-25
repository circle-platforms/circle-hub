import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { earlierBriefDigest, fidelityBrief, fidelityProblems, fidelityState } from './fidelity.ts';
import { goodData } from './test-support.ts';
import { englishCallError, formatCallError } from './text.ts';
import { applyFidelityBriefs } from './fidelity-apply.ts';
import { briefFile, buildFidelityBriefs, verdictFile } from './fidelity-brief.ts';
import { runFidelityPlumb } from './fidelity-plumb.ts';
import { parsePlumbGateError } from './plumb-cli.ts';
import { assertEnglish } from '../testing/english.ts';

const RECORD = { schema: 'recompose-record@2', test_case_identifier: { id: 'doc-1:c-1' }, test_objective: { text: '合成意图', verbatim: true }, traceability: { source_atoms: [{ id: 'a1', kind: 'intent', text: '合成意图' }, { id: 'a2', kind: 'action', text: '配置合成名字' }] }, preconditions: [], test_inputs: { actions: [{ atom_id: 'a2', text: '配置合成名字', parameter_bindings: [] }] }, open_issues: [] };

async function runBriefCall(run: string, plans: string, briefs: string) {
  try {
    const out = await buildFidelityBriefs({ run, plans, out: briefs });
    return { code: 0, stdout: JSON.stringify(out) + '\n', stderr: '' };
  } catch (error) {
    return { code: 1, stdout: '', stderr: formatCallError(error) + '\n' };
  }
}
async function runApplyCall(run: string, plans: string, briefs: string) {
  try {
    const out = await applyFidelityBriefs({ run, plans, briefs });
    return { code: 0, stdout: JSON.stringify(out) + '\n', stderr: '' };
  } catch (error) {
    return { code: 1, stdout: '', stderr: formatCallError(error) + '\n' };
  }
}
async function workspace() {
  const dir = await mkdtemp(join(tmpdir(), 'cc-fidelity-')); const plans = join(dir, 'plans'), briefs = join(dir, 'briefs'); await mkdir(plans);
  await writeFile(join(dir, 'run.json'), JSON.stringify({ run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', items: [{ id: 'doc-1:c-1', fields: { recomposition: { record: RECORD } } }, { id: 'doc-1:c-2', fields: {} }] }));
  const data = goodData() as unknown as Record<string, unknown>; (data.steps as Array<Record<string, unknown>>)[0].args = ['widget name {{name:40}}'];
  await writeFile(join(plans, '00.json'), JSON.stringify({ item: 'doc-1:c-1', handling: 'handled', slots: { plan: [{ data }] } }));
  await writeFile(join(plans, '01.json'), JSON.stringify({ item: 'doc-1:c-2', handling: 'handled', slots: { plan: [{ data: goodData() }] } }));
  const runBrief = () => runBriefCall(dir, plans, briefs);
  const runApply = () => runApplyCall(dir, plans, briefs);
  const planOf = async () => JSON.parse(await readFile(join(plans, '00.json'), 'utf8'));
  const verdictPath = async () => { const { fidelity: _f, ...rest } = (await planOf()).slots.plan[0].data; return verdictFile(briefs, '00', fidelityBrief('doc-1:c-1', RECORD, rest)!.brief_sha256); };
  return { dir, plans, briefs, runBrief, runApply, planOf, verdictPath };
}
const VERDICT = { steps: [{ n: 'a2', verdict: 'preserved', step_indices: [1], rationale: '合成理由：第 1 步配置了名字' }], disclosure: '合成说明：作者的一步由第 1 步实现。' };

test('a plan in which an audit finds something is kept with that judgment where it is asked for, and the brief tool says of it that it is judged and not that it is released', async () => {
  const w = await workspace(), into = join(w.dir, 'advised');
  await w.runBrief();
  await writeFile(await w.verdictPath(), JSON.stringify({ ...VERDICT, steps: [{ ...VERDICT.steps[0], verdict: 'changed' }] }));
  const out = await applyFidelityBriefs({ run: w.dir, plans: w.plans, briefs: w.briefs, into });
  assert.deepEqual([out.ready, out.rows.map((row) => row.verdict)], [false, ['changed']]);
  const kept = JSON.parse(await readFile(join(into, '00.json'), 'utf8')) as { slots: { plan: Array<{ data: { fidelity: { steps: Array<{ verdict: string }> } } }> } };
  assert.equal(kept.slots.plan[0]!.data.fidelity.steps[0]!.verdict, 'changed');
  await writeFile(join(w.plans, '00.json'), JSON.stringify(kept));
  const [row] = (await buildFidelityBriefs({ run: w.dir, plans: w.plans, out: join(w.dir, 'briefs-2') })).briefs as Array<{ judged?: true; released?: true }>;
  assert.deepEqual([row!.judged, row!.released], [true, undefined]);
});

test('--run is the run directory like task-brief.ts: the run.json file is refused by the brief and the merge helpers with the one-line correct form, and nothing is written', async () => {
  const w = await workspace();
  const runFile = join(w.dir, 'run.json');
  const form = "合法写法：--run '<运行目录>'（放 run.json 的目录，不是 run.json 文件）。";
  for (const [name, refused] of [
    ['fidelity-brief', await runBriefCall(runFile, w.plans, w.briefs)],
    ['fidelity-apply', await runApplyCall(runFile, w.plans, w.briefs)],
  ] as const) {
    assert.equal(refused.code, 1, name);
    assert.equal(refused.stdout, '', name);
    assert.ok(refused.stderr.startsWith(`参数无效：--run ${runFile} 不是普通目录。`), `${name}: ${refused.stderr}`);
    assert.ok(refused.stderr.trimEnd().endsWith(form), `${name}: ${refused.stderr}`);
    assert.equal(refused.stderr.trim().split('\n').length, 1, name);
  }
  await assert.rejects(readdir(w.briefs), { code: 'ENOENT' }, 'a refused call creates no brief directory');
  const bare = await mkdtemp(join(tmpdir(), 'cc-fidelity-bare-'));
  const empty = await runBriefCall(bare, w.plans, w.briefs);
  assert.equal(empty.code, 1);
  assert.match(empty.stderr, /^不存在：找不到 --run 目录里的 run\.json 文件 /);
  assert.equal((await w.runBrief()).code, 0);
});

test('a brief says of a plan that carries its judgment whether that one releases it today: not where the plan is another one now, not where the auditor had found it wanting, and not where an earlier release had asked him otherwise', async () => {
  const w = await workspace(), released = async (): Promise<unknown> => (await buildFidelityBriefs({ run: w.dir, plans: w.plans, out: join(w.dir, 'again') })).briefs.find((row) => row.file === '00.json')?.released;
  assert.equal((await w.runBrief()).code, 0);
  assert.equal(await released(), undefined, 'nobody has judged it');
  await writeFile(await w.verdictPath(), JSON.stringify(VERDICT)); assert.equal((await w.runApply()).code, 0);
  assert.equal(await released(), true);
  const judged = await w.planOf(), changed = structuredClone(judged), refused = structuredClone(judged);
  changed.slots.plan[0].data.steps[0].args = ['widget name another']; refused.slots.plan[0].data.fidelity.steps[0].verdict = 'changed';
  // 62 plans of one compile were released under the question of 1.5.0, some of them with checks that read what the device itself had printed: today's question has no answer from that audit.
  const earlier = structuredClone(judged), { fidelity, ...data } = earlier.slots.plan[0].data, digest = earlierBriefDigest('1.5.0', 'doc-1:c-1', RECORD, data);
  assert.ok(typeof digest === 'string' && digest !== fidelity.brief_sha256);
  fidelity.brief_sha256 = digest;
  for (const plan of [changed, refused, earlier]) { await writeFile(join(w.plans, '00.json'), JSON.stringify(plan)); assert.equal(await released(), undefined); }
});

test('the brief is computed from the expanded plan the Hub will receive, with the literal measured, one file per case with authored actions', async () => {
  const w = await workspace();
  const { code, stdout, stderr } = await w.runBrief();
  assert.equal(code, 0, stderr);
  const printed = JSON.parse(stdout);
  assert.deepEqual(printed.skipped, [{ file: '01.json', reason: 'Missing recomposition test steps; plan not audited yet' }]);
  assert.equal(printed.briefs.length, 1);
  assert.equal(printed.briefs[0].state, 'unknown');
  assert.deepEqual(printed.to_audit, [printed.briefs[0].brief]);
  const expanded = await w.planOf();
  assert.doesNotMatch(JSON.stringify(expanded), /\{\{name:40\}\}/, 'the plan file was expanded and written back');
  const current = fidelityBrief('doc-1:c-1', RECORD, expanded.slots.plan[0].data)!;
  assert.equal(printed.briefs[0].brief, briefFile(w.briefs, '00', current.brief_sha256), 'named by the digest');
  assert.match(printed.briefs[0].verdict, /\/00\.[0-9a-f]{8}\.verdict\.json$/);
  const written = JSON.parse(await readFile(printed.briefs[0].brief, 'utf8'));
  assert.deepEqual(written, current);
  assert.deepEqual(written.lengths_counted_by_program!.map((row: { length: number }) => row.length), [40]);
  assert.equal(printed.briefs[0].brief_sha256, written.brief_sha256);
});

test('one brief directory lasts across repairs and nothing in it is overwritten: an unchanged plan keeps its verdict, a changed plan gets a new brief', async () => {
  const w = await workspace();
  const first = JSON.parse((await w.runBrief()).stdout).briefs[0];
  await writeFile(first.verdict, JSON.stringify(VERDICT));
  const again = JSON.parse((await w.runBrief()).stdout);
  assert.equal(again.briefs[0].state, 'unconfirmed'); assert.deepEqual(again.to_audit, []);
  const plan = await w.planOf(); plan.slots.plan[0].data.steps[1].args = ['echo 192.0.2.91'];
  await writeFile(join(w.plans, '00.json'), JSON.stringify(plan));
  const changed = JSON.parse((await w.runBrief()).stdout);
  assert.equal(changed.briefs[0].state, 'unknown'); assert.deepEqual(changed.to_audit, [changed.briefs[0].brief]);
  assert.notEqual(changed.briefs[0].brief, first.brief, 'another plan, another brief file');
  const names = (await readdir(w.briefs)).sort();
  assert.equal(names.filter((name) => name.endsWith('.brief.json')).length, 2, 'the earlier brief stays as it was');
  assert.equal(names.filter((name) => name.endsWith('.verdict.json')).length, 1, 'the earlier verdict stays under its own name');
  assert.equal(JSON.parse((await w.runApply()).stdout).attention[0].state, '未知', 'and is not merged into the changed plan');
});

test('half a brief that a stopped call left is written whole by the next call', async () => {
  const w = await workspace();
  const { brief } = JSON.parse((await w.runBrief()).stdout).briefs[0];
  const whole = await readFile(brief, 'utf8');
  await writeFile(brief, whole.slice(0, whole.length / 2));
  assert.equal((await w.runBrief()).code, 0);
  assert.equal(await readFile(brief, 'utf8'), whole);
  assert.deepEqual((await readdir(w.briefs)).length, 1, 'nothing else is left there');
});

test('a verdict is merged only for the plan it answered, with the digest the tool writes; what the Hub would return is said before submitting', async () => {
  const w = await workspace();
  // Each reason has two readers: message is for people, english for the writer of the plan.
  const both = (row: { message: string; english: string }) => { assert.match(row.message, /[\u4e00-\u9fff]/); assertEnglish(row.english); return row.english; };
  const before = JSON.parse((await w.runApply()).stdout);
  assert.deepEqual([before.ready, before.attention[0].state], [false, '未知'], 'no brief yet'); both(before.attention[0]);
  await w.runBrief();
  assert.equal(JSON.parse((await w.runApply()).stdout).attention[0].state, '未知');
  await writeFile(await w.verdictPath(), JSON.stringify({ ...VERDICT, brief_sha256: 'f'.repeat(64) }));
  assert.equal(JSON.parse((await w.runApply()).stdout).attention[0].state, '未知', 'the auditor writes two items; the digest is the tool’s');
  await writeFile(await w.verdictPath(), JSON.stringify({ ...VERDICT, steps: [] }));
  const shapeless = JSON.parse((await w.runApply()).stdout).attention[0];
  assert.equal(shapeless.state, '未知'); assert.match(both(shapeless), /steps must hold/);
  await writeFile(await w.verdictPath(), '{"steps": [');
  assert.match(both(JSON.parse((await w.runApply()).stdout).attention[0]), /not valid JSON/);
  assert.equal((await w.planOf()).slots.plan[0].data.fidelity, undefined, 'nothing merged so far');

  await writeFile(await w.verdictPath(), JSON.stringify(VERDICT));
  const file = JSON.parse((await w.runBrief()).stdout).briefs[0].brief;
  const original = JSON.parse(await readFile(file, 'utf8'));
  const altered = fidelityBrief('doc-1:c-1', RECORD, { steps: [{ method: 'other' }] })!;
  for (const saved of [{ ...original, intent: 'unscoped' }, { ...original, author_steps: [] }, { ...original, blocks: [] }, { brief_sha256: original.brief_sha256 }, altered]) {
    await writeFile(file, JSON.stringify(saved));
    const refused = JSON.parse((await w.runApply()).stdout);
    assert.deepEqual([refused.ready, refused.merged.length, (await w.planOf()).slots.plan[0].data.fidelity], [false, 0, undefined]);
  }
  await writeFile(file, JSON.stringify(original));
  const done = JSON.parse((await w.runApply()).stdout);
  assert.deepEqual([done.ready, done.merged, done.attention], [true, [{ file: '00.json', preserved: 1, changed: 0, unrealized: 0 }], []]);
  const plan = await w.planOf(), data = plan.slots.plan[0].data, { fidelity, ...rest } = data;
  const current = fidelityBrief('doc-1:c-1', RECORD, rest)!;
  assert.equal(fidelity.brief_sha256, current.brief_sha256);
  assert.deepEqual(fidelityProblems(current, fidelity).problems, [], 'what the Hub checks passes');
  assert.equal(JSON.parse((await w.runBrief()).stdout).briefs[0].state, 'unconfirmed', 'the merged verdict is not part of the brief');

  data.steps[1].args = ['echo 192.0.2.92']; await writeFile(join(w.plans, '00.json'), JSON.stringify(plan));
  assert.equal(JSON.parse((await w.runApply()).stdout).attention[0].state, '未知');
  await w.runBrief();
  await writeFile(await w.verdictPath(), JSON.stringify({ steps: [{ ...VERDICT.steps[0], verdict: 'changed' }], disclosure: VERDICT.disclosure }));
  const returned = JSON.parse((await w.runApply()).stdout);
  assert.deepEqual([returned.ready, returned.merged[0].changed, returned.attention[0].state], [false, 1, '未确认']);
  assert.match(returned.attention[0].message, /审核没有放行测试步骤 a2：合成理由.*判断错误，原因编写模型的问题，下一步由编写模型修改这条自动化用例，再交给独立模型检查/);
  assert.equal(both({ ...returned.attention[0], english: returned.attention[0].english.replace(VERDICT.steps[0].rationale, '') }), 'for the test step a2 the audit found a wrong device that the plan would still pass: ""');
  assert.deepEqual(returned.rows, [{ file: '00.json', n: 'a2', verdict: 'changed', step_indices: [1], rationale: VERDICT.steps[0].rationale }]);
  assert.equal((await w.planOf()).slots.plan[0].data.fidelity.steps[0].verdict, 'changed', 'the verdict is merged as the auditor gave it');

  // A step judged preserved without the plan steps that carry it out: what is missing is in the verdict, and nobody judged the plan.
  await writeFile(await w.verdictPath(), JSON.stringify({ steps: [{ ...VERDICT.steps[0], step_indices: [] }], disclosure: VERDICT.disclosure }));
  const [gap] = JSON.parse((await w.runApply()).stdout).attention;
  assert.deepEqual([gap.state, gap.advice], ['未知', undefined]); assert.match(both(gap), /does not say which steps of the plan carry it out/);
  assert.match(gap.message, /没有指出自动化用例里哪几步实现它.*下一步由独立模型重新写出检查结果$/); assert.doesNotMatch(gap.message, /判断错误|编写模型/);
});

test('the state for a judgment service has added_precondition exemptions from preconditions, plan.precondition_source, and block_context.preconditions, and no prose of the writer', () => {
  const recWithStates = {
    ...RECORD,
    preconditions: [
      { id: 'pre-a2', atom_id: 'a2', status: 'missing', adjudication_state: 'missing_prerequisite', summary: '手册要求本端与对端均需先配置 peer', source_refs: ['配置 dut0 widget peer', '配置 dut0 widget challenge'] },
      { id: 'pre-a3', atom_id: 'a3', status: 'declared', adjudication_state: 'settled', summary: '已确定', source_refs: [] },
    ],
  };
  const plan = structuredClone(goodData());
  (plan.steps[0] as unknown as Record<string, unknown>).description = '编写自述：不应出现在 brief 中';
  (plan.steps[0] as unknown as Record<string, unknown>).precondition_source = { reference: 'knowledge:manual#widget-peer-ex1', text: 'Example: configure peer and challenge on the local and the peer device' };
  const briefSourced = fidelityState('doc-1:c-1', recWithStates, plan)!;
  assert.equal(briefSourced.exemptions.length, 2);
  assert.equal(briefSourced.exemptions[0]!.kind, 'added_precondition');
  assert.equal(briefSourced.exemptions[0]!.origin, 'record.preconditions');
  assert.deepEqual(briefSourced.exemptions[0]!.prerequisites, ['配置 dut0 widget peer', '配置 dut0 widget challenge']);
  assert.equal(briefSourced.exemptions[1]!.kind, 'added_precondition');
  assert.equal(briefSourced.exemptions[1]!.origin, 'plan.precondition_source');
  assert.deepEqual(briefSourced.exemptions[1]!.step_indices, [1]);
  assert.equal(briefSourced.exemptions[1]!.reference, 'knowledge:manual#widget-peer-ex1');
  assert.equal(JSON.stringify([briefSourced, fidelityBrief('doc-1:c-1', recWithStates, plan)]).includes('编写自述'), false, 'step.description never leaks to the audit');

  const blockPlanData = {
    bucket: 'bed-1',
    blocks: [
      { id: 'prep_peer', kind: 'CONFIG', call: { object: 'dut0', method: 'cmd_config', args: ['widget peer 192.0.2.2'], keywords: {} }, description: '隐藏描述' },
      { id: 'main_step', kind: 'CONFIG', call: { object: 'dut1', method: 'cmd_config', args: ['widget peer 192.0.2.1'], keywords: {} } },
    ],
    steps: [],
    expects: [],
    replacements: [],
    block_context: {
      preconditions: [
        { id: 'p1', state: 'present', for: 'main_step', established_by: ['prep_peer'], quote: { reference: 'knowledge:manual#widget-peer', text: 'Both peers must declare widget peer' } },
        { id: 'p2', state: 'absent', for: 'main_step', established_by: [], quote: { reference: 'knowledge:manual#missing', text: 'ignored when absent' } },
      ],
      causal_links: [],
      responders: [],
    },
  };
  const briefBlocks = fidelityState('doc-1:c-1', RECORD, blockPlanData)!;
  assert.equal(briefBlocks.exemptions.length, 1);
  assert.equal(briefBlocks.exemptions[0]!.origin, 'block_context.preconditions');
  assert.deepEqual(briefBlocks.exemptions[0]!.step_indices, [1]);
  assert.deepEqual(briefBlocks.exemptions[0]!.established_by, ['prep_peer']);

  const unsourcedPlan = structuredClone(goodData());
  (unsourcedPlan.steps[0] as unknown as Record<string, unknown>).description = '擅自添加但自称前置';
  const briefUnsourced = fidelityState('doc-1:c-1', RECORD, unsourcedPlan)!;
  assert.deepEqual(briefUnsourced.exemptions, []);
  assert.equal(JSON.stringify(briefUnsourced).includes('擅自添加但自称前置'), false);
});

test('Bug #17 & #18: handling=skipped is skipped by fidelity-brief, and standalone verdict + model_disclosure merge cleanly in fidelity-apply', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cc-fidelity-bugs-'));
  try {
    const plans = join(dir, 'plans'), briefs = join(dir, 'briefs');
    await mkdir(plans);
    await writeFile(join(dir, 'run.json'), JSON.stringify({
      run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa',
      items: [
        { id: 'doc-1:c-1', fields: { recomposition: { record: RECORD } } },
        { id: 'doc-1:c-skip', fields: { recomposition: { record: RECORD } } },
      ],
    }));
    await writeFile(join(plans, '00.json'), JSON.stringify({ item: 'doc-1:c-1', handling: 'handled', slots: { plan: [{ data: goodData() }] } }));
    await writeFile(join(plans, '01.json'), JSON.stringify({ item: 'doc-1:c-skip', handling: 'skipped', reason: '前置暂不具备' }));

    const briefRes = await runBriefCall(dir, plans, briefs);
    assert.equal(briefRes.code, 0, briefRes.stderr);
    const briefJson = JSON.parse(briefRes.stdout);
    assert.equal(briefJson.briefs.length, 1);
    assert.deepEqual(briefJson.skipped, [{ file: '01.json', reason: '模型声明跳过，理由没有经过检查' }]);

    const sha = briefJson.briefs[0].brief_sha256;
    await writeFile(briefJson.briefs[0].verdict, JSON.stringify({
      steps: [{
        ...VERDICT.steps[0],
        model_judgment: {
          status: '未确认',
          decided_by: '模型',
          model_version: 'plumb-27b-0.5.0',
          task: 'sequence',
          choice: '保持',
          confidence: 0.91,
          gate: { action: 'pass' },
        },
      }],
      disclosure: VERDICT.disclosure,
      model_disclosure: {
        status: '未确认',
        decided_by: '模型',
        model_version: 'plumb-27b-0.5.0',
        review_required_steps: [],
      },
    }));
    const applyRes = await runApplyCall(dir, plans, briefs);
    assert.equal(applyRes.code, 0, applyRes.stderr);
    const applyJson = JSON.parse(applyRes.stdout);
    assert.equal(applyJson.ready, true);
    assert.deepEqual(applyJson.merged, [{ file: '00.json', preserved: 1, changed: 0, unrealized: 0 }]);

    const mergedPlan = JSON.parse(await readFile(join(plans, '00.json'), 'utf8'));
    assert.equal(mergedPlan.slots.plan[0].data.fidelity.brief_sha256, sha);
    assert.equal(mergedPlan.slots.plan[0].data.fidelity.model_disclosure.model_version, 'plumb-27b-0.5.0');
    assert.equal(mergedPlan.slots.plan[0].data.fidelity.steps[0].model_judgment.choice, '保持');
  } finally {
    await import('node:fs/promises').then((m) => m.rm(dir, { recursive: true, force: true }));
  }
});

test('a plan the audit cannot take is told to people and to its writer: step IDs of another case, commands too long for the judge, a judgment of another question', async () => {
  const w = await workspace(), gate = async () => {
    const ran = await runFidelityPlumb(['--run', w.dir, '--plans', w.plans, '--briefs', w.briefs, '--base-url', 'http://127.0.0.1:9', '--allow-insecure-http', '--key-stdin'], { stdinText: 'synthetic-plumb-key\n', env: {} });
    assert.notEqual(ran.code, 0, ran.stdout);
    const said = parsePlumbGateError(ran.stderr)!; assert.match(said.message, /^参数无效：.*[\u4e00-\u9fff]/); assertEnglish(said.english); return said.english!;
  };
  const plan = await w.planOf(), steps = plan.slots.plan[0].data.steps, save = () => writeFile(join(w.plans, '00.json'), JSON.stringify(plan));
  steps[0].author_step_refs = ['z9']; await save();
  const unknown = await gate(); for (const fact of ['/steps/0/author_step_refs/0 has "z9"', 'valid step IDs: a2']) assert.ok(unknown.includes(fact), unknown);
  await assert.rejects(buildFidelityBriefs({ run: w.dir, plans: w.plans, out: w.briefs }), (error: Error) => { assert.match(formatCallError(error), /author_step_refs 只写重组记录里的测试步骤编号/); assert.ok(englishCallError(error).includes('valid step IDs: a2')); return true; });

  steps[0].author_step_refs = ['a2']; steps[0].args = [Array.from({ length: 1600 }, (_, n) => `widget name part${n}`).join('\n')]; await save();
  const long = await gate(); for (const fact of ['2400 tokens', '00.json a2 (', 'did not judge the plan']) assert.ok(long.includes(fact), long);

  steps[0].args = ['widget name short']; await save(); await w.runBrief();
  await writeFile(await w.verdictPath(), JSON.stringify(VERDICT));
  assert.match(await gate(), /holds a judgment of 00\.json that was made with another question/);
});
