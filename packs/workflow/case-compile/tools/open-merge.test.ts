import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CONTRACT_DOC, MANIFEST_DOC, PROFILE_DOC } from '../functions/test-support.ts';
import { compileMindmap, compileProjection } from '../testing/tool-projection.ts';
import { boundRecord } from '../testing/late-binding.ts';
import { coreModel } from '../testing/workbook-model.ts';
import { generationFixture } from '../testing/workbook.ts';
import { GENERATOR, generateWorkbook } from '../functions/generate.ts';
import { PlanNotLowered } from '../functions/plan-ir.ts';
import { SYSEXITS } from '../functions/sysexits.ts';
import type { Failure } from '../functions/failure.ts';
import { withParts, writeBatchRuns } from '../functions/batch-runs.ts';
import { INTERNAL, pausedClock, scriptedHub } from '../testing/scripted-hub.ts';
import { hubTools, type CallTool, type ToolAnswer } from './open-compile.ts';
import { MERGE_STATE_SCHEMA, SUBMIT_SECONDS, main, openMerge, openMergeStep, unsatisfied, envelopeRefusal, MergeRefused, type OpenMergeDeps } from './open-merge.ts';
import { CallFailure } from '../functions/text.ts';

const PLAN = 'run_01planplanplanplanplan00', RECOMPOSE = 'run_01recomposerecompose00', MERGE = 'run_01mergemergemergemerge0';
const WORKBOOK = Buffer.from(generateWorkbook(generationFixture())), DIGEST = createHash('sha256').update(WORKBOOK).digest('hex');
const said = (envelope: Record<string, unknown>, failed = false): ToolAnswer => ({ failed, text: `合成答复\n供模型引用\n${JSON.stringify(envelope)}`, envelope });
const requirement = (name: string, status = 'satisfied', text = '') => ({ requirement: name, status, claims: text ? [{ statement: { text, verdict: 'fail' } }] : [] });
const answerOf = (rows: Array<{ item: string; requirements: unknown[] }>) => `合成答复\n供模型引用\n${JSON.stringify({ call_result: 'ok', acceptance: 'accepted', result: { partitions: { accepted: rows } } })}`;
const ROWS = (workbook: string, other = 'satisfied', words = '') => ['doc:1', 'doc:2'].map((item) => ({ item, requirements: [requirement('commands_known', item === 'doc:2' ? other : 'satisfied', item === 'doc:2' ? words : ''), requirement('workbook_verified', workbook, workbook === 'satisfied' ? '' : '缺少自动化用例 Excel')] }));

async function world(openExtra: Record<string, unknown> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'open-merge-'));
  await mkdir(join(dir, 'plans'));
  await writeFile(join(dir, 'plans', '00.json'), '{}');
  await writeFile(join(dir, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, subject: 'agile:mindmap:900001', product: 'widget', build: 'Fixture_Build_A', booking: 'run_01bookingbookingbooking0', recompose_run: RECOMPOSE, recompose_record: 'rec:' + 'a'.repeat(64), plan_run: PLAN, ...openExtra }));
  return dir;
}
const ids = ['990000000000000001', '990000000000000002', '990000000000000009'];
/** A specification that the plan run of a compile is bound to. */
const SPEC = { reference: 'src:' + '6'.repeat(64), artifact: '7'.repeat(64) }, BOUND = { ...SPEC, slot: 'evidence', role: 'expected', media_type: 'text/markdown; charset=utf-8' };
function makeDeps(answers: { plan: string; merge: string }, parameters: Record<string, unknown> = { exclude: [ids[2]] }, references = false, lateResult?: string, sourceResult?: string) {
  const calls: Array<{ fn: string; run?: string; timeoutSec?: number }> = [];
  let n = 0;
  const deps: OpenMergeDeps = {
    submitPlans: async (input) => {
      calls.push({ fn: 'submitPlans', run: input.run, timeoutSec: input.timeoutSec });
      const text = input.run === PLAN ? answers.plan : answers.merge;
      const answerPath = join(input.plans, `answer-${++n}.txt`);
      await writeFile(answerPath, text);
      return { expanded: [], itemsCount: 2, leftCount: 0, skippedLabels: [], text, failed: false, answerPath };
    },
    fetchRun: async (input) => {
      calls.push({ fn: 'fetchRun', run: input.run });
      await mkdir(input.out, { recursive: true });
      await writeFile(join(input.out, 'run.json'), JSON.stringify({ run: PLAN, parameters, sources: [
        { slot: 'subject', reference: 'src:' + compileMindmap(ids).sha256, external: 'agile:mindmap:900001@' + '5'.repeat(64) },
        { slot: 'contract', reference: 'src:' + '2'.repeat(64), external: 'doc:doc:runner-contract@' + '2'.repeat(64) },
        { slot: 'inventory', reference: 'src:' + '3'.repeat(64), external: 'doc:doc:bed-topology@' + '3'.repeat(64) },
        { slot: 'profile', reference: 'src:' + '4'.repeat(64), external: 'doc:doc:runtime-profile@' + '4'.repeat(64) },
        { slot: 'recomposition_run', reference: 'rec:' + 'a'.repeat(64) },
        ...(sourceResult ? [{ slot: 'recomposition_result', reference: sourceResult }] : []), BOUND,
      ].map((source) => references ? { slot: source.slot, reference: source.reference } : source) }));
      await writeFile(join(input.out, 'result.json'), '{}'); await writeFile(join(input.out, 'submission.json'), '{}');
      if (lateResult) await writeFile(join(input.out, 'late.json'), JSON.stringify({ schema: 'run-late@1', run: PLAN, resolved_at: '2026-01-01T00:00:00.000Z', late: { inputs: [{ slot: 'recomposition_result', run: RECOMPOSE, reference: lateResult }], refresh: null }, items: [] }));
      return { run: input.run, files: {} };
    },
    generateWorkbook: async (input) => {
      calls.push({ fn: 'generateWorkbook' });
      await writeFile(input.outPath, WORKBOOK);
      return { sha256: DIGEST, items: 2, warnings: [] } as unknown as Awaited<ReturnType<NonNullable<OpenMergeDeps['generateWorkbook']>>>;
    },
  };
  return { deps, calls };
}
function hub(answers: Partial<Record<string, ToolAnswer>>, planItems = ['900001:1', '900001:2'], lateResult?: string) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const delivered = planItems.map((item) => ({ item, requirements: [
    { requirement: 'plan', status: 'satisfied', claims: [{ statement: { data: generationFixture().slots } }] },
    { requirement: 'commands_known', status: 'satisfied', claims: [{ statement: { verdict: 'pass', data: { command_catalog: generationFixture().fields.command_catalog } } }] },
  ] }));
  const project = compileProjection(ids, {
    ['src:' + '2'.repeat(64)]: { model: CONTRACT_DOC },
    ['src:' + '3'.repeat(64)]: { model: MANIFEST_DOC },
    ['src:' + '4'.repeat(64)]: { model: PROFILE_DOC },
    [`src:${DIGEST}`]: { sha256: DIGEST, parser: 'xlsx@1', model: coreModel(WORKBOOK) },
    [PLAN]: boundRecord('plan_result', 'validation_result', { schema: 'validation@1', acceptance: 'accepted', run: PLAN, locks: { pack: GENERATOR }, partitions: { accepted: delivered } }, 'd'.repeat(64)),
  });
  const call: CallTool = async (name, args) => {
    calls.push({ name, args });
    const answer = answers[name];
    assert.ok(answer, `unexpected call ${name}`);
    if (name === 'start_run') {
      const inputs = args.inputs;
      let request = args;
      if (lateResult) {
        assert.ok(inputs !== null && typeof inputs === 'object' && !Array.isArray(inputs));
        request = { ...args, inputs: { ...inputs, recomposition_result: { run: RECOMPOSE } } };
      }
      const items = project(request);
      assert.deepEqual(items.map((item) => item.id), planItems);
      if (!answer.failed) return said({ ...answer.envelope, run: { run: MERGE, items } });
    }
    return answer;
  };
  return { calls, connect: () => call };
}
async function step(dir: string, connect: () => CallTool, deps: OpenMergeDeps, stdin = ['synthetic-token-1234'], more: string[] = []) {
  const out: string[] = [], err: string[] = [], wOut = process.stdout.write, wErr = process.stderr.write, cwd = process.cwd();
  process.chdir(dir);
  process.stdout.write = ((text: string) => { out.push(text); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((text: string) => { err.push(text); return true; }) as typeof process.stderr.write;
  try {
    const code = await main(['--hub', 'http://127.0.0.1:9/mcp', '--open', 'open-compile.json', '--plans', 'plans', '--model', 'synthetic-model', '--out', 'merge', ...more], async () => stdin, connect, deps);
    // The kind of a failure stands in a line before the answer.
    const lines = out.join('').split('\n').filter(Boolean), failed = lines[0]?.includes('"tool-failure@1"') ? JSON.parse(lines.shift()!) as Failure : undefined;
    return { code, err: err.join(''), json: lines.length ? JSON.parse(lines.join('\n')) : null, kind: failed?.kind };
  } finally { process.stdout.write = wOut; process.stderr.write = wErr; process.chdir(cwd); }
}
const UPLOADED = said({ call_result: 'ok', acceptance: 'accepted', reference: 'src:' + DIGEST, media_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
const STARTED = said({ call_result: 'ok', record: 'rec:' + 'c'.repeat(64), run: { run: MERGE, items: [{}, {}] } });

test('a plan that cannot be lowered ends the merge with the place for people and what is wrong with it, which the lowering says in English alone', async () => {
  const problems = [0, 1, 2, 3].map((n) => ({ pointer: `/steps/${n}`, message: `a synthetic fault of the step ${n}` }));
  const refused = await step(await world(), hub({}).connect, { submitPlans: async () => { throw new PlanNotLowered('doc:1', problems); } });
  assert.deepEqual([refused.code, refused.kind, refused.json, refused.err.trimEnd().split('\n')], [SYSEXITS.EX_DATAERR, 'fault', null, [
    '参数无效：自动化用例文件 doc:1 展开不成要提交的格式，有 4 处问题（/steps/0、/steps/1、/steps/2 等）。请修正自动化用例文件后重试。',
    `Invalid parameters: doc:1 cannot be lowered: ${problems.map((one) => `${one.pointer}: ${one.message}`).join('; ')}. Correct the plan at these places.`,
  ]]);
});

test('segmented merge executes one bounded step per call using AIP-151 LRO and merge-state.json', async () => {
  const dir = await world();
  const d = makeDeps({ plan: answerOf(ROWS('pending')), merge: answerOf(ROWS('satisfied')) });
  const h = hub({ upload_file: UPLOADED, start_run: STARTED });

  const s1 = await step(dir, h.connect, d.deps);
  assert.deepEqual([s1.code, s1.json.name, s1.json.done, s1.json.metadata.step, s1.json.metadata.next_step], [0, `operations/merge/${PLAN}`, false, 'submit_plan', 'build_and_upload_workbook']);
  assert.equal(d.calls.length, 1); assert.equal(d.calls[0]!.timeoutSec, SUBMIT_SECONDS); assert.equal(SUBMIT_SECONDS, 480);

  const s2 = await step(dir, h.connect, d.deps);
  assert.deepEqual([s2.code, s2.json.done, s2.json.metadata.step, s2.json.metadata.next_step], [0, false, 'build_and_upload_workbook', 'start_merge_run']);
  assert.equal(h.calls.length, 1);

  const s3 = await step(dir, h.connect, d.deps);
  assert.deepEqual([s3.code, s3.json.done, s3.json.metadata.step, s3.json.metadata.merge_run], [0, false, 'start_merge_run', MERGE]);
  const persisted = JSON.parse(await readFile(join(dir, 'merge', 'merge-state.json'), 'utf8'));
  assert.deepEqual([persisted.schema, persisted.merge_run, persisted.step, persisted.plans], [MERGE_STATE_SCHEMA, MERGE, 'submit_merge', 'plans'], 'with the collection that its workbook was made from');
  assert.ok(Math.abs(Date.now() - Date.parse(persisted.opened_at)) < 60_000, 'and when its run was opened');

  const s4 = await step(dir, h.connect, d.deps);
  assert.deepEqual([s4.code, s4.json.done, s4.json.metadata.step], [0, true, 'done']);
  assert.deepEqual(s4.json.response, { schema: 'open-merge@1', plan_run: PLAN, merge_run: MERGE, workbook: 'src:' + DIGEST, xlsx: join('merge', 'case.xlsx'), items: 2, plans: 'plans', opened_at: persisted.opened_at });
  assert.deepEqual(d.calls.map((c) => `${c.fn}:${c.run ?? ''}`), [`submitPlans:${PLAN}`, `fetchRun:${PLAN}`, 'generateWorkbook:', `submitPlans:${MERGE}`]);
  assert.deepEqual(h.calls[1]!.args.parameters, { exclude: ['990000000000000009'], plan_run: PLAN });
  const start = h.calls[1]!.args as { inputs: Record<string, unknown> } & Record<string, unknown>;
  assert.deepEqual([start.pack, start.product, start.build, start.predecessor, start.version], ['case-compile', 'widget', 'Fixture_Build_A', PLAN, undefined], 'product and build beside the pack, no version line of its own');
  assert.deepEqual(start.inputs, {
    subject: { external: 'agile:mindmap:900001' }, contract: { external: 'doc:doc:runner-contract@' + '2'.repeat(64) }, inventory: { external: 'doc:doc:bed-topology@' + '3'.repeat(64) }, profile: { external: 'doc:doc:runtime-profile@' + '4'.repeat(64) },
    recomposition_run: { reference: 'rec:' + 'a'.repeat(64) }, recomposition_result: { run: RECOMPOSE }, plan_result: { run: PLAN }, workbook: { reference: 'src:' + DIGEST }, evidence: [SPEC],
  }, 'the documents are the revisions the plan run froze, not the names alone; only the mind map loses its revision');

  const idempotent = await step(dir, h.connect, d.deps);
  assert.deepEqual([idempotent.code, idempotent.json.done, idempotent.json.metadata.resumed, d.calls.length], [0, true, true, 4]);
});

test('merge keeps the late-bound recomposition result used by the plan', async () => {
  const dir = await world(), reference = 'rec:' + 'd'.repeat(64);
  const d = makeDeps({ plan: answerOf(ROWS('pending')), merge: answerOf(ROWS('satisfied')) }, undefined, false, reference);
  const h = hub({ upload_file: UPLOADED, start_run: STARTED }, undefined, reference);
  assert.equal((await step(dir, h.connect, d.deps)).code, 0);
  assert.equal((await step(dir, h.connect, d.deps)).code, 0);
  const third = await openMergeStep(h.connect(), { hub: 'http://127.0.0.1:9/mcp', origin: 'http://127.0.0.1:9', open: JSON.parse(await readFile(join(dir, 'open-compile.json'), 'utf8')), openFile: 'open-compile.json', plans: join(dir, 'plans'), model: 'synthetic-model', out: join(dir, 'merge'), token: 'synthetic-token-1234' }, d.deps);
  assert.equal(third.done, false);
  assert.equal((await step(dir, h.connect, d.deps)).code, 0);
  const start = h.calls[1]!.args as { inputs: Record<string, unknown> };
  assert.deepEqual(start.inputs.recomposition_result, { reference });
});

test('merge uses the frozen recomposition result when there is no late file', async () => {
  const dir = await world(), reference = 'rec:' + 'd'.repeat(64);
  const d = makeDeps({ plan: answerOf(ROWS('pending')), merge: answerOf(ROWS('satisfied')) }, undefined, false, undefined, reference);
  const h = hub({ upload_file: UPLOADED, start_run: STARTED }, undefined, reference);
  assert.equal((await step(dir, h.connect, d.deps)).code, 0);
  assert.equal((await step(dir, h.connect, d.deps)).code, 0);
  const third = await openMergeStep(h.connect(), { hub: 'http://127.0.0.1:9/mcp', origin: 'http://127.0.0.1:9', open: JSON.parse(await readFile(join(dir, 'open-compile.json'), 'utf8')), openFile: 'open-compile.json', plans: join(dir, 'plans'), model: 'synthetic-model', out: join(dir, 'merge'), token: 'synthetic-token-1234' }, d.deps);
  assert.equal(third.done, false);
  const start = h.calls[1]!.args as { inputs: Record<string, unknown> };
  assert.deepEqual(start.inputs.recomposition_result, { reference });
});

test('the start of a merge run that the Hub itself failed to carry out is sent again with the key it was saved with, and then ends the step as something that passes; the next call of the step goes on with that key', async (t) => {
  const dir = await world(), clock = pausedClock(), d = makeDeps({ plan: answerOf(ROWS('pending')), merge: answerOf(ROWS('satisfied')) }), h = hub({ upload_file: UPLOADED, start_run: STARTED });
  for (const _step of ['submit_plan', 'build_and_upload_workbook']) assert.equal((await step(dir, h.connect, d.deps)).code, 0);
  const down = await scriptedHub(t, () => INTERNAL), failed = await step(dir, () => hubTools(down.origin, 'synthetic-token-1234'), { ...d.deps, retry: { timing: clock.timing } });
  assert.deepEqual([failed.code, failed.kind, failed.json, clock.paused, down.starts.length, new Set(down.starts.map((args) => args.client_key)).size], [SYSEXITS.EX_UNAVAILABLE, 'hub_failed', null, [5_000, 15_000, 45_000], 4, 1]);
  assert.match(failed.err, /^暂时不可用：Hub 没有做成 start_run 调用：Hub 内部错误/);
  assert.equal((await step(dir, h.connect, d.deps)).json.metadata.merge_run, MERGE);
  assert.equal(h.calls.at(-1)!.args.client_key, down.starts[0]!.client_key);
});

test('crashed start_merge_run resumption never re-opens a second merge_run on Hub', async () => {
  const dir = await world();
  const d = makeDeps({ plan: answerOf(ROWS('pending')), merge: answerOf(ROWS('satisfied')) });
  const h = hub({ upload_file: UPLOADED, start_run: STARTED });
  assert.equal((await step(dir, h.connect, d.deps)).code, 0);
  assert.equal((await step(dir, h.connect, d.deps)).code, 0);
  const s3 = await step(dir, h.connect, d.deps);
  assert.equal(s3.code, 0);
  const startCalls = h.calls.filter((c) => c.name === 'start_run').length;
  // Simulate crash that wrote merge_run before advancing step
  const statePath = join(dir, 'merge', 'merge-state.json');
  const state = JSON.parse(await readFile(statePath, 'utf8'));
  state.step = 'start_merge_run';
  await writeFile(statePath, JSON.stringify(state));
  const recovered = await step(dir, h.connect, d.deps);
  assert.deepEqual([recovered.code, recovered.json.done, recovered.json.metadata.resumed, h.calls.filter((c) => c.name === 'start_run').length], [0, false, true, startCalls]);
  const s4 = await step(dir, h.connect, d.deps);
  assert.deepEqual([s4.code, s4.json.done, s4.json.response.merge_run], [0, true, MERGE]);
});

test('merge opens with the plan run parameters and reference-only sources through openMerge helper', async () => {
  const scope = { words: '前两条', cases: ids.slice(0, 2) };
  for (const [parameters, ordinals] of [
    [{}, [1, 2, 3]], [{ scope }, [1, 2]], [{ scope, exclude: [ids[1]] }, [1]],
  ] as const) {
    const planItems = ordinals.map((n) => `synthetic-map:${n}`);
    const d = makeDeps({ plan: answerOf(ROWS('pending')), merge: answerOf(ROWS('satisfied')) }, parameters, true);
    const h = hub({ upload_file: UPLOADED, start_run: STARTED }, planItems);
    const dir = await world();
    const merged = await openMerge(h.connect(), {
      hub: 'http://127.0.0.1:9/mcp', open: JSON.parse(await readFile(join(dir, 'open-compile.json'), 'utf8')),
      openFile: 'open-compile.json', plans: join(dir, 'plans'), model: 'synthetic-model', out: join(dir, 'merge'), token: 'synthetic-token-1234',
    }, d.deps);
    assert.deepEqual([merged.planRun, merged.mergeRun, merged.items], [PLAN, MERGE, 2]);
    assert.deepEqual(h.calls[1]!.args.parameters, { ...parameters, plan_run: PLAN });
  }
});

test('refuses missing plans, failed plan check, occupied directory, and merge refusal with SYSEXITS', async () => {
  const shortDir = await world({ items: 3 });
  const shortRes = await step(shortDir, hub({}).connect, makeDeps({ plan: '', merge: '' }).deps);
  assert.deepEqual([shortRes.code, existsSync(join(shortDir, 'merge'))], [65, false]);
  assert.match(shortRes.err, /^参数无效：plans 里有 1 份自动化用例，这次编译有 3 条，没有提交。/);

  const badPlanDir = await world();
  const badPlanRes = await step(badPlanDir, hub({}).connect, makeDeps({ plan: answerOf(ROWS('pending', 'unsatisfied', '命令不在锁定命令树里：合成原话')), merge: '' }).deps);
  assert.deepEqual([badPlanRes.code, badPlanRes.json.error.cases.length, existsSync(join(badPlanDir, 'merge'))], [65, 1, false]);

  const occupiedDir = await world();
  await mkdir(join(occupiedDir, 'merge'));
  await writeFile(join(occupiedDir, 'merge', 'stray.txt'), 'kept');
  const occRes = await step(occupiedDir, hub({}).connect, makeDeps({ plan: '', merge: '' }).deps);
  assert.equal(occRes.code, 75);
  assert.match(occRes.err, /^已被占用：/);

  const refusedDir = await world();
  const d = makeDeps({ plan: answerOf(ROWS('pending')), merge: answerOf(ROWS('unsatisfied')) });
  const h = hub({ upload_file: UPLOADED, start_run: STARTED });
  assert.equal((await step(refusedDir, h.connect, d.deps)).code, 0);
  assert.equal((await step(refusedDir, h.connect, d.deps)).code, 0);
  assert.equal((await step(refusedDir, h.connect, d.deps)).code, 0);
  const s4 = await step(refusedDir, h.connect, d.deps);
  assert.deepEqual([s4.code, s4.json.done, s4.json.error.code], [65, true, 65]);
  const refused = JSON.parse(await readFile(join(refusedDir, 'merge', 'refused.json'), 'utf8'));
  assert.deepEqual([refused.plan_run, refused.merge_run, refused.cases.map((r: { item: string }) => r.item)], [PLAN, MERGE, ['doc:1', 'doc:2']]);

  const emptyTok = await step(await world(), hub({}).connect, makeDeps({ plan: '', merge: '' }).deps, []);
  assert.equal(emptyTok.code, 78);
});

test('what is not satisfied is read from every partition of the answer; the workbook requirement can be left out', () => {
  const envelope = { acceptance: 'accepted', result: { partitions: { accepted: ROWS('pending'), pending: [{ item: 'doc:3', requirements: [requirement('scenario_kept', 'unsatisfied', '审计判场景被改')] }] } } };
  assert.deepEqual(unsatisfied(envelope, ['workbook_verified']), { items: ['doc:1', 'doc:2', 'doc:3'], refused: [{ item: 'doc:3', requirement: 'scenario_kept', words: '审计判场景被改', english: 'scenario_kept' }], unjudged: [] });
  assert.equal(unsatisfied(envelope).refused.length, 3);
});

// The answer to a hand-in (Prefer: return=minimal) has what a check says to a model, and the place, beside the Chinese. A check of an older pack may have no English: then its code is told.
test('a refusal has the English of its check and the place in the plan for the next writer, and the code where the check has no English', async () => {
  const words = '合成：命令不在命令树里', row = { item: 'doc:2', requirement: 'commands_known', words };
  const refusal = async (statement: Record<string, unknown>) => {
    const rows = [{ item: 'doc:1', disposition: 'accepted', requirements: [{ requirement: 'commands_known', status: 'satisfied' }] }, { item: 'doc:2', disposition: 'pending', requirements: [
      { requirement: 'commands_known', status: 'unsatisfied', statements: [{ text: words, verdict: 'fail', code: 'unknown_command', ...statement }] }, { requirement: 'workbook_verified', status: 'pending' }] }];
    const plan = `合成答复\n供模型引用\n${JSON.stringify({ call_result: 'ok', acceptance: 'accepted', item_statuses: rows })}`;
    return (await step(await world(), hub({}).connect, makeDeps({ plan, merge: '' }).deps)).json.error.cases;
  };
  assert.deepEqual(await refusal({ english: 'No command of the tree begins with it.', pointer: '/steps/3' }), [{ ...row, english: 'commands_known: /steps/3: No command of the tree begins with it.' }]);
  assert.deepEqual(await refusal({}), [{ ...row, english: 'commands_known: unknown_command' }]);
});

// The third batch of a real compile on 2026-12-23: the Hub took the workbook of 24 cases and the function that builds what is checked broke for every one of them. The words and the shape are those of its answer.
const BROKE = '未知（检查 workbook_verified 的被判对象没有构建出来）：包内函数的输出超过了大小上限，已被终止';
const broke = (name: string) => ({ requirement: name, status: 'pending', claims: [{ statement: { text: BROKE, verdict: 'error', reason: 'check_error' } }] });
const brokeFor = (...items: string[]) => answerOf(['doc:1', 'doc:2'].map((item) => ({ item, requirements: [requirement('commands_known'), items.includes(item) ? broke('workbook_verified') : requirement('workbook_verified')] })));
const inMerge = (dir: string, name: string) => JSON.parse(readFileSync(join(dir, 'merge', name), 'utf8'));

test('a merge the Hub gave no judgement of is no refusal: the same plans go in once more, and what the Hub says then is kept beside the merge', async () => {
  const dir = await world(), answers = { plan: answerOf(ROWS('pending')), merge: brokeFor('doc:1', 'doc:2') };
  const d = makeDeps(answers), h = hub({ upload_file: UPLOADED, start_run: STARTED }), go = (...more: string[]) => step(dir, h.connect, d.deps, undefined, more);
  for (let n = 0; n < 3; n++) assert.equal((await go()).code, 0);
  const first = await go();
  assert.deepEqual([first.code, first.json.done, first.json.metadata.step, first.json.metadata.next_step, first.json.metadata.unjudged, first.json.metadata.said], [0, false, 'submit_merge', 'submit_merge', 2, BROKE]);
  assert.deepEqual([inMerge(dir, 'merge-state.json').step, inMerge(dir, 'merge-state.json').asked, existsSync(join(dir, 'merge', 'unjudged.json'))], ['submit_merge', true, false]);

  // The pause is taken in the tool, and the hand-in has what is left of the command.
  const paused: number[] = [];
  d.deps.retry = { timing: { now: () => 0, pause: async (ms) => { paused.push(ms); } } };
  const second = await go('--after-sec', '120');
  assert.deepEqual([paused, d.calls.at(-1)], [[120_000], { fn: 'submitPlans', run: MERGE, timeoutSec: 450 }]);
  assert.deepEqual([second.code, second.json.done, second.json.error.unjudged, second.json.error.cases], [69, true, join('merge', 'unjudged.json'), undefined]);
  assert.match(second.err, /^等待：120 秒后原样重新提交\n暂时不可用：2 条自动化用例交给 Hub 检查了两次，都没有得到结论：未知（检查 workbook_verified/);
  assert.deepEqual(inMerge(dir, 'unjudged.json'), { schema: 'merge-unjudged@1', plan_run: PLAN, run: MERGE, cases: ['doc:1', 'doc:2'].map((item) => ({ item, requirement: 'workbook_verified', words: BROKE })), said: BROKE });
  assert.equal(existsSync(join(dir, 'merge', 'refused.json')), false);
  const asked = d.calls.length, again = await go();
  assert.deepEqual([again.code, again.json.error.unjudged, d.calls.length], [69, join('merge', 'unjudged.json'), asked], 'the plans do not go in a third time');
  assert.equal((await go('--after-sec', '301')).code, 64);
});

test('a hand-in that the Hub has not judged to its end when the wait is over is asked for again with the same plans, twice at the most, and each step has waits of its own', async () => {
  const dir = await world(), d = makeDeps({ plan: answerOf(ROWS('pending')), merge: answerOf(ROWS('satisfied')) }), h = hub({ upload_file: UPLOADED, start_run: STARTED }), go = () => step(dir, h.connect, d.deps);
  // The client gives up waiting so often before it gets an answer.
  const late = new Map([[PLAN, 2], [MERGE, 2]]), answer = d.deps.submitPlans!;
  d.deps.submitPlans = async (input, retry) => {
    const left = late.get(input.run)!;
    if (left === 0) return answer(input, retry);
    late.set(input.run, left - 1);
    throw Object.assign(new CallFailure('temporarily_unavailable', '合成：Hub 480 秒内没有答复', '合成'), { cause: new DOMException('synthetic', 'TimeoutError') });
  };
  const steps: unknown[] = [];
  for (let n = 0; n < 8; n++) { const made = await go(); assert.equal(made.code, 0, made.err); steps.push([made.json.metadata.step, made.json.metadata.still_judging ?? false]); if (made.json.done) break; }
  assert.deepEqual(steps, [['submit_plan', true], ['submit_plan', true], ['submit_plan', false], ['build_and_upload_workbook', false], ['start_merge_run', false], ['submit_merge', true], ['submit_merge', true], ['done', false]]);
  assert.equal(inMerge(dir, 'merge-state.json').waited, undefined);
  // The third time it ends as something that passes, and says what happened. Any other failure ends it at once.
  const again = await world();
  late.set(PLAN, 3);
  const end = async () => step(again, h.connect, d.deps);
  assert.deepEqual([(await end()).code, (await end()).code], [0, 0]);
  const over = await end();
  assert.deepEqual([over.code, over.err.includes('合成：Hub 480 秒内没有答复')], [69, true]);
  d.deps.submitPlans = async () => { throw new CallFailure('temporarily_unavailable', '合成：Hub 不可达', '合成'); };
  assert.equal((await step(await world(), h.connect, d.deps)).code, 69);
});

test('what the Hub judges the second time stands, and each step of a merge has a second time of its own', async () => {
  const dir = await world(), answers = { plan: answerOf(['doc:1', 'doc:2'].map((item) => ({ item, requirements: [item === 'doc:2' ? broke('commands_known') : requirement('commands_known'), requirement('workbook_verified', 'pending', '缺少自动化用例 Excel')] }))), merge: brokeFor('doc:2') };
  const d = makeDeps(answers), h = hub({ upload_file: UPLOADED, start_run: STARTED }), go = () => step(dir, h.connect, d.deps);
  const plans = await go();
  assert.deepEqual([plans.code, plans.json.metadata.step, plans.json.metadata.next_step, plans.json.metadata.unjudged], [0, 'submit_plan', 'submit_plan', 1], 'a workbook that is not there yet is not what is asked of the plans');
  answers.plan = answerOf(ROWS('pending'));
  assert.deepEqual([(await go()).json.metadata.next_step, inMerge(dir, 'merge-state.json').asked], ['build_and_upload_workbook', undefined]);
  for (let n = 0; n < 2; n++) assert.equal((await go()).code, 0);
  assert.deepEqual([(await go()).json.metadata.unjudged, inMerge(dir, 'merge-state.json').asked], [1, true]);
  answers.merge = answerOf(ROWS('satisfied'));
  const done = await go();
  assert.deepEqual([done.code, done.json.done, done.json.response.items, inMerge(dir, 'merge-state.json').asked], [0, true, 2, undefined]);
});

test('beside a case the Hub judged against, one it did not judge is not named as refused; a hand-in the Hub could not check as a whole was not judged either', async () => {
  const dir = await world(), against = answerOf([{ item: 'doc:1', requirements: [requirement('workbook_verified', 'unsatisfied', '合成：第 3 行和计划不一致'), broke('commands_known')] }, { item: 'doc:2', requirements: [broke('workbook_verified')] }]);
  const answers = { plan: answerOf(ROWS('pending')), merge: against }, d = makeDeps(answers), h = hub({ upload_file: UPLOADED, start_run: STARTED });
  for (let n = 0; n < 3; n++) assert.equal((await step(dir, h.connect, d.deps)).code, 0);
  const refused = await step(dir, h.connect, d.deps);
  assert.deepEqual([refused.code, refused.json.error.cases, inMerge(dir, 'refused.json').cases], [65, ...Array(2).fill([{ item: 'doc:1', requirement: 'workbook_verified', words: '合成：第 3 行和计划不一致', english: 'workbook_verified' }])]);

  const whole = await world(), said = '检查来源读取预算已用尽，核验未完成', unread = `合成答复\n供模型引用\n${JSON.stringify({ call_result: 'error', acceptance: 'not_accepted', errors: [{ code: 'SOURCE_READ_FAILED', message: said }, { code: 'SOURCE_READ_FAILED', message: said }] })}`;
  const e = makeDeps({ plan: unread, merge: '' });
  const once = await step(whole, h.connect, e.deps), twice = await step(whole, h.connect, e.deps);
  assert.deepEqual([once.code, once.json.metadata.unjudged, once.json.metadata.said, twice.code, inMerge(whole, 'unjudged.json').cases, inMerge(whole, 'unjudged.json').said], [0, 2, said, 69, [], said]);
});

test('a merge that comes to nothing says whether the Hub refused the plans and the workbook themselves: a lease that is over and a Hub that does not answer are none of them', async () => {
  const refusing = (code: string, path?: string): ToolAnswer => said({ call_result: 'error', errors: [{ code, message: 'synthetic', ...(path ? { path } : {}) }] }, true);
  const last = async (answer: ToolAnswer) => {
    const dir = await world(), d = makeDeps({ plan: answerOf(ROWS('pending')), merge: '' }), h = hub({ upload_file: UPLOADED, start_run: answer });
    for (let n = 0; n < 2; n++) assert.equal((await step(dir, h.connect, d.deps)).code, 0);
    return step(dir, h.connect, d.deps);
  };
  const content = await last(refusing('SUBMISSION_SCHEMA_VIOLATION', '/inputs/workbook')), lease = await last(refusing('LEASE_EXPIRED'));
  assert.deepEqual([content, lease].map((one) => [one.code, one.json.error.turned_down, one.kind]), [[65, true, 'hub_refused'], [65, undefined, 'booking_over']]);
  // The record of the run is read before the run of a part is opened. No answer, after the retries of the read, is an outage.
  const rows = withParts([{ batch: 1, total: 1, count: 2, cases: ids.slice(0, 2) }], (autoid) => (autoid === ids[0] ? 2 : 3)), dir = await world({ batches: rows, items: 2 }), clock = pausedClock(), { deps } = makeDeps({ plan: '', merge: '' });
  deps.retry = { timing: clock.timing, fetch: async () => { throw new TypeError('fetch failed'); } };
  const away = await step(dir, hub({}).connect, deps, undefined, ['--batch', '2']);
  assert.deepEqual([away.code, away.json?.error?.turned_down, away.kind], [69, undefined, 'hub_silent'], away.err);
});

test('a part of a batch that was taken apart is merged in runs that have its cases alone, whatever run the batch was given with its recomposition', async () => {
  // 30 cases: the Hub cuts them into 24 and 6 (functions/project.ts), and the second batch was taken apart into 4 and 2, of which the last left the round.
  const all = Array.from({ length: 30 }, (_, n) => '99000000000000' + (1000 + n)), second = all.slice(24), part = second.slice(0, 4), gone = second[5]!;
  const rows = withParts([{ batch: 1, total: 2, count: 24, cases: all.slice(0, 24) }, { batch: 2, total: 2, count: 6, cases: second }], (autoid) => (part.includes(autoid) ? 3 : second.includes(autoid) ? 4 : undefined));
  const dir = await world({ batches: rows, items: 30 }), project = compileProjection(all, { ['src:' + '2'.repeat(64)]: { model: CONTRACT_DOC }, ['src:' + '3'.repeat(64)]: { model: MANIFEST_DOC }, ['src:' + '4'.repeat(64)]: { model: PROFILE_DOC } });
  for (const [n, autoid] of all.entries()) if (autoid !== gone) await writeFile(join(dir, 'plans', `${String(n).padStart(2, '0')}.json`), '{}');
  const runs = { plan_run: PLAN, recompose_run: RECOMPOSE, recompose_record: 'rec:' + 'a'.repeat(64), late_run: 'run_01latelatelatelatelate00' };
  await writeBatchRuns(join(dir, 'open-compile.json'), new Map([[2, runs]]));
  const read: string[] = [], started: Array<Record<string, unknown>> = [], { deps } = makeDeps({ plan: '', merge: answerOf(ROWS('pending')) });
  deps.retry = { fetch: async (url) => { read.push(String(url).split('/run-export/')[1]!); return new Response(JSON.stringify({ schema: 'run-export@1', run: { run: PLAN, parameters: { exclude: [all[0]] }, sources: [
    { slot: 'subject', reference: 'src:' + compileMindmap(all).sha256 }, ...['contract', 'inventory', 'profile'].map((slot, n) => ({ slot, reference: 'src:' + String(n + 2).repeat(64) })), { slot: 'recomposition_run', reference: 'rec:' + 'a'.repeat(64) }, BOUND,
  ] } })); } };
  const evidence: unknown[] = [];
  const call: CallTool = async (name, args) => { assert.equal(name, 'start_run'); evidence.push((args.inputs as Record<string, unknown>).evidence); started.push({ parameters: args.parameters, predecessor: args.predecessor, cases: (project(args) as Array<{ fields: { autoid: string } }>).map((item) => item.fields.autoid) }); return said({ call_result: 'ok', record: 'rec:' + 'c'.repeat(64), run: { run: MERGE, items: [] } }); };
  const opened = await step(dir, () => call, deps, undefined, ['--batch', '3']);
  assert.deepEqual([opened.code, opened.json.metadata.step, opened.json.metadata.batch_plan_run], [0, 'start_plan_run', MERGE], opened.err);
  assert.deepEqual(started, [{ parameters: { exclude: [all[0], ...second.slice(4)], batch: 2 }, predecessor: PLAN, cases: part }], 'the Hub knows the batch by its own number, and projects the cases of the part alone');
  assert.deepEqual(read, [`${PLAN}/run`], 'the run the batch was given has all its cases and is not asked for');
  assert.deepEqual(evidence, [[SPEC]], 'its plans can quote the specifications of the plan run that they were checked against');
  // The directory lacks the plan of the case that left the round. It is of another part.
  assert.equal((await step(dir, () => call, deps, undefined, ['--batch', '3'])).json.metadata.next_step, 'build_and_upload_workbook');

  // A batch that goes to the devices while others are still written leaves out its cases that do not run now: the same steps, whatever run it was given, and their plans may be missing.
  const early = await world({ batches: [{ batch: 1, total: 2, count: 24, cases: all.slice(0, 24) }, { batch: 2, total: 2, count: 6, cases: second }], items: 30 }), late = second.slice(3), given = ['--batch', '2', '--without', late.join(',')];
  for (const [n, autoid] of all.entries()) if (second.includes(autoid) && !late.includes(autoid)) await writeFile(join(early, 'plans', `${n}.json`), '{}');
  await writeBatchRuns(join(early, 'open-compile.json'), new Map([[2, runs]]));
  const begun = await step(early, () => call, deps, undefined, given);
  assert.deepEqual([begun.code, begun.json.metadata.step, started.at(-1)], [0, 'start_plan_run', { parameters: { exclude: [all[0], ...late], batch: 2 }, predecessor: PLAN, cases: second.slice(0, 3) }], begun.err);
  assert.equal((await step(early, () => call, deps, undefined, given)).json.metadata.next_step, 'build_and_upload_workbook');
  const kept = JSON.parse(await readFile(join(early, 'merge', 'merge-state.json'), 'utf8'));
  assert.deepEqual([kept.without, kept.plans], [late, 'plans'], 'a launch that goes on with the merge finds them there');
  for (const [words, said] of [[['--batch', '2', '--without', all[1]!], /不在第 2 批里/], [['--batch', '2', '--without', second.join(',')], /全部用例/], [['--without', late[0]!], /--without/]] as Array<[string[], RegExp]>) {
    const refused = await step(await world({ batches: [{ batch: 1, total: 2, cases: all.slice(0, 24) }, { batch: 2, total: 2, cases: second }], items: 30 }), () => call, deps, undefined, words);
    assert.equal(refused.code, SYSEXITS.EX_USAGE); assert.match(refused.err + JSON.stringify(refused.json ?? ''), said);
  }
});

// Matrix row 588: no run that comes after the plan run of a round can go to the devices once the booking of that plan run is over.
test('the plans of a round that has another booking than its plan run was opened under are judged in a run that comes after that booking, in a compile of one batch too, and a run that a batch was given before it is left', async () => {
  const NEW = 'run_01anotherbookinganother0', LATE = 'run_01latelatelatelatelate00', JUDGED = 'run_01judgedjudgedjudgedjud0', under = { booking: NEW, plan_booking: 'run_01bookingbookingbooking0' };
  const batches = [{ batch: 1, total: 2, cases: ['990000000000001000'] }, { batch: 2, total: 2, cases: ['990000000000001001'] }];
  for (const [open, words, after, begins] of [
    [under, [], NEW, true], [{ ...under, batches }, ['--batch', '2'], PLAN, true], [{ ...under, batches }, ['--batch', '2'], NEW, false], [{ batches }, ['--batch', '2'], PLAN, false],
  ] as const) {
    const dir = await world(open), d = makeDeps({ plan: answerOf(ROWS('pending')), merge: answerOf(ROWS('satisfied')) }), starts: Array<Record<string, unknown>> = [];
    const call: CallTool = async (name, args) => { if (name === 'upload_file') return UPLOADED; starts.push(args); return said({ call_result: 'ok', record: 'rec:' + 'c'.repeat(64), run: { run: args.inputs !== null && Object.hasOwn(args.inputs as object, 'workbook') ? MERGE : JUDGED, items: [] } }); };
    await writeBatchRuns(join(dir, 'open-compile.json'), new Map([[2, { plan_run: PLAN, recompose_run: RECOMPOSE, recompose_record: 'rec:' + 'a'.repeat(64), late_run: LATE }]]));
    const sources = [{ slot: 'subject', external: 'agile:mindmap:900001' }, ...['runner-contract', 'bed-topology', 'runtime-profile'].map((name, n) => ({ slot: ['contract', 'inventory', 'profile'][n], external: `doc:doc:${name}@${String(n + 2).repeat(64)}` })), { slot: 'recomposition_run', reference: 'rec:' + 'a'.repeat(64) }];
    d.deps.retry = { fetch: async (url) => { const [run, what] = String(url).split('/run-export/')[1]!.split('/') as [string, string]; return new Response(JSON.stringify(what === 'successors' ? { schema: 'run-successors@1', run, successors: [] } : { schema: 'run-export@1', run: { run, parameters: {}, sources, predecessor: run === LATE ? after : undefined, submission_due: new Date(Date.now() + 86_400_000).toISOString() } })); } };
    const begun = await step(dir, () => call, d.deps, undefined, [...words]), came = (): unknown[] => starts.map((args) => [args.predecessor, args.knowledge_of]);
    assert.ok(begun.json, begun.err);
    assert.deepEqual([begun.code, begun.json.metadata.step, begun.json.metadata.batch_plan_run, came()], [0, 'start_plan_run', begins ? JUDGED : LATE, begins ? [[NEW, PLAN]] : []], JSON.stringify(open));
    // The merge run comes after the run that judged the plans, as it does in every compile, and reads what the round reads.
    if (words.length) continue;
    for (const next of ['build_and_upload_workbook', 'start_merge_run', 'submit_merge']) assert.equal((await step(dir, () => call, d.deps)).json.metadata.next_step, next);
    assert.deepEqual([came(), d.calls.map((c) => c.run).filter(Boolean)], [[[NEW, PLAN], [JUDGED, PLAN]], [JUDGED, JUDGED]]);
  }
});

test('the only workbook of a compile that is merged anew is judged in a plan run of its own where a merge run follows that of the compile, and in that one where none does', async () => {
  const JUDGED = 'run_01judgedjudgedjudgedjud0', sources = [{ slot: 'subject', external: 'agile:mindmap:900001' }, ...['runner-contract', 'bed-topology', 'runtime-profile'].map((name, n) => ({ slot: ['contract', 'inventory', 'profile'][n], external: `doc:doc:${name}@${String(n + 2).repeat(64)}` })), { slot: 'recomposition_run', reference: 'rec:' + 'a'.repeat(64) }];
  for (const [before, successors, own] of [['merge-1', [MERGE], true], ['merge-1', [], false], ['notes', [MERGE], false]] as const) {
    const dir = await world(), d = makeDeps({ plan: answerOf(ROWS('pending')), merge: answerOf(ROWS('satisfied')) }), starts: Array<Record<string, unknown>> = [], asked: string[] = [];
    await mkdir(join(dir, before));
    const call: CallTool = async (_name, args) => { starts.push(args); return said({ call_result: 'ok', record: 'rec:' + 'c'.repeat(64), run: { run: JUDGED, items: [] } }); };
    d.deps.retry = { fetch: async (url) => { const [run, what] = String(url).split('/run-export/')[1]!.split('/') as [string, string]; asked.push(what); return new Response(JSON.stringify(what === 'successors' ? { schema: 'run-successors@1', run, successors } : { schema: 'run-export@1', run: { run, parameters: {}, sources } })); } };
    const begun = await step(dir, () => call, d.deps);
    assert.ok(begun.json, begun.err);
    assert.deepEqual([begun.json.metadata.step, starts.map((args) => [args.predecessor, args.knowledge_of]), asked.includes('successors')], [own ? 'start_plan_run' : 'submit_plan', own ? [[PLAN, PLAN]] : [], before === 'merge-1'], before + successors.length);
  }
});

// From the actual whole refusal in the 2026-12-21 compile story. W08 R[1]
// reports the named bad quotation and the deferred workbook checks together.
// These are receipt projections over synthetic errors; no Hub or checks are replaced.
const badQuote = { code: 'QUOTE_MISMATCH', item: 'doc:1', requirement: 'plan', path: '/items/0/slots/plan/0/quotes/2/text', message: 'Synthetic non-verbatim quotation', fix: 'Use a verbatim quotation' };
const waitingWorkbook = { code: 'missing_input', item: 'doc:2', requirement: 'workbook_verified', path: '/items/1', message: 'Synthetic proof awaiting its workbook', rounds_left: 1 };
const refusedEnvelope = (errors: unknown[]) => JSON.stringify({ call_result: 'error', acceptance: 'not_accepted', errors, result: { partitions: { accepted: [], rejected: [], pending: [] } } });
function planRefusal(errors: unknown[], planStage = true): MergeRefused {
  try { envelopeRefusal(refusedEnvelope(errors), 'plan', planStage); }
  catch (error) { assert.ok(error instanceof MergeRefused); return error; }
  throw new Error('The rejected submission did not throw');
}

test('a whole plan rejection retains named quotation errors and keeps the workbook checks from identifying unrelated cases', () => {
  const errors = [badQuote, waitingWorkbook, { ...waitingWorkbook, rounds_left: 2 }];
  const refused = planRefusal(errors);
  assert.equal(refused.exitCode, 65);
  assert.deepEqual(refused.hubErrors, errors);
  assert.deepEqual(refused.cases.map(({ item, requirement }) => ({ item, requirement })), [{ item: badQuote.item, requirement: badQuote.requirement }]);
  assert.ok(refused.cases[0]!.words.includes(badQuote.message) && refused.cases[0]!.words.includes(badQuote.path));
});

test('a mixed or anonymous whole refusal does not identify only some of its cases', () => {
  const examples: unknown[][] = [
    [badQuote, { ...badQuote, item: undefined }],
    [badQuote, { ...badQuote, path: '/cross_item/0/quotes/0/text' }],
    [badQuote, { ...badQuote, requirement: 'expected_grounded' }],
    [badQuote, { ...waitingWorkbook, code: 'check_error' }],
    [badQuote, { ...waitingWorkbook, requirement: 'expected_grounded' }],
    [badQuote, { ...waitingWorkbook, path: '/items' }],
    [badQuote, { ...waitingWorkbook, item: undefined }],
    [badQuote, { code: 'RUN_SUPERSEDED', path: '/run', message: 'Synthetic run refusal' }],
    [badQuote, { ...badQuote, code: 'REFERENCE_UNRESOLVED' }],
    [waitingWorkbook],
  ];
  for (const errors of examples) {
    const serialized = JSON.parse(JSON.stringify(errors));
    const refused = planRefusal(errors);
    assert.deepEqual(refused.cases, []);
    assert.deepEqual(refused.hubErrors, serialized);
  }
  const atMerge = planRefusal([badQuote, waitingWorkbook], false);
  assert.deepEqual(atMerge.cases, []);
  assert.deepEqual(atMerge.hubErrors, [badQuote, waitingWorkbook]);
});
