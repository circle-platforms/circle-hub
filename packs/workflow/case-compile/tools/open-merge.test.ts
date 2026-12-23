import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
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
import type { CallTool, ToolAnswer } from './open-compile.ts';
import { MERGE_STATE_SCHEMA, SUBMIT_SECONDS, main, openMerge, openMergeStep, unsatisfied, envelopeRefusal, MergeRefused, type OpenMergeDeps } from './open-merge.ts';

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
        ...(sourceResult ? [{ slot: 'recomposition_result', reference: sourceResult }] : []),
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
async function step(dir: string, connect: () => CallTool, deps: OpenMergeDeps, stdin = ['synthetic-token-1234']) {
  const out: string[] = [], err: string[] = [], wOut = process.stdout.write, wErr = process.stderr.write, cwd = process.cwd();
  process.chdir(dir);
  process.stdout.write = ((text: string) => { out.push(text); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((text: string) => { err.push(text); return true; }) as typeof process.stderr.write;
  try {
    const code = await main(['--hub', 'http://127.0.0.1:9/mcp', '--open', 'open-compile.json', '--plans', 'plans', '--model', 'synthetic-model', '--out', 'merge'], async () => stdin, connect, deps);
    return { code, out: out.join(''), err: err.join(''), json: out.join('').trim() ? JSON.parse(out.join('').trim()) : null };
  } finally { process.stdout.write = wOut; process.stderr.write = wErr; process.chdir(cwd); }
}
const UPLOADED = said({ call_result: 'ok', acceptance: 'accepted', reference: 'src:' + DIGEST, media_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
const STARTED = said({ call_result: 'ok', record: 'rec:' + 'c'.repeat(64), run: { run: MERGE, items: [{}, {}] } });

test('a plan that cannot be lowered ends the merge with the place for people and what is wrong with it, which the lowering says in English alone', async () => {
  const problems = [0, 1, 2, 3].map((n) => ({ pointer: `/steps/${n}`, message: `a synthetic fault of the step ${n}` }));
  const refused = await step(await world(), hub({}).connect, { submitPlans: async () => { throw new PlanNotLowered('doc:1', problems); } });
  assert.deepEqual([refused.code, refused.out, refused.err.trimEnd().split('\n')], [SYSEXITS.EX_DATAERR, '', [
    '参数无效：计划文件 doc:1 展开不成要提交的自动化用例，有 4 处问题（/steps/0、/steps/1、/steps/2 等）。请修正计划文件后重试。',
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
  assert.deepEqual([persisted.schema, persisted.merge_run, persisted.step], [MERGE_STATE_SCHEMA, MERGE, 'submit_merge']);

  const s4 = await step(dir, h.connect, d.deps);
  assert.deepEqual([s4.code, s4.json.done, s4.json.metadata.step], [0, true, 'done']);
  assert.deepEqual(s4.json.response, { schema: 'open-merge@1', plan_run: PLAN, merge_run: MERGE, workbook: 'src:' + DIGEST, xlsx: join('merge', 'case.xlsx'), items: 2 });
  assert.deepEqual(d.calls.map((c) => `${c.fn}:${c.run ?? ''}`), [`submitPlans:${PLAN}`, `fetchRun:${PLAN}`, 'generateWorkbook:', `submitPlans:${MERGE}`]);
  assert.deepEqual(h.calls[1]!.args.parameters, { exclude: ['990000000000000009'], plan_run: PLAN });
  const start = h.calls[1]!.args as { inputs: Record<string, unknown> } & Record<string, unknown>;
  assert.deepEqual([start.pack, start.product, start.build, start.predecessor, start.version], ['case-compile', 'widget', 'Fixture_Build_A', PLAN, undefined], 'product and build beside the pack, no version line of its own');
  assert.deepEqual(start.inputs, {
    subject: { external: 'agile:mindmap:900001' }, contract: { external: 'doc:doc:runner-contract@' + '2'.repeat(64) }, inventory: { external: 'doc:doc:bed-topology@' + '3'.repeat(64) }, profile: { external: 'doc:doc:runtime-profile@' + '4'.repeat(64) },
    recomposition_run: { reference: 'rec:' + 'a'.repeat(64) }, recomposition_result: { run: RECOMPOSE }, plan_result: { run: PLAN }, workbook: { reference: 'src:' + DIGEST },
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
  assert.match(shortRes.err, /^参数无效：plans 里有 1 份计划，这次编译有 3 条，没有提交。/);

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
  assert.deepEqual(unsatisfied(envelope, ['workbook_verified']), { items: 3, rows: [{ item: 'doc:3', requirement: 'scenario_kept', words: '审计判场景被改' }] });
  assert.equal(unsatisfied(envelope).rows.length, 3);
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
