import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { earlierBriefDigest, fidelityBrief } from './fidelity.ts';
import { goodData } from './test-support.ts';
import { CallFailure } from './text.ts';
import { briefFile, verdictFile } from './fidelity-brief.ts';
import { carryPlansRun, type CarryIo } from './carry-plans.ts';

const SOURCE_RUN = 'run_01aaaaaaaaaaaaaaaaaaaaaaaa';
const TARGET_RUN = 'run_01bbbbbbbbbbbbbbbbbbbbbbbb';
const RECORD_A = {
  schema: 'recompose-record@2',
  test_case_identifier: { id: 'doc:c1' },
  test_objective: { text: '合成意图 A', verbatim: true },
  traceability: {
    source_atoms: [
      { id: 'a1', kind: 'intent', text: '合成意图 A' },
      { id: 'a2', kind: 'action', text: '配置合成规则 A' },
    ],
  },
  preconditions: [],
  test_inputs: { actions: [{ atom_id: 'a2', text: '配置合成规则 A', parameter_bindings: [] }] },
  open_issues: [],
};
const VERDICT_A = {
  steps: [{ n: 'a2', verdict: 'preserved', step_indices: [1], rationale: '第 1 步实现原始动作' }],
  disclosure: '合成说明：第 1 步覆盖原始动作。',
};

const shaHex = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

function makeSources() {
  return [
    { slot: 'subject', role: 'input', reference: 'src:' + 'a'.repeat(64) },
    { slot: 'contract', role: 'input', reference: 'src:' + 'b'.repeat(64) },
    { slot: 'inventory', role: 'input', reference: 'src:' + 'c'.repeat(64) },
    { slot: 'profile', role: 'input', reference: 'src:' + 'd'.repeat(64) },
  ];
}

function makePlanWithFidelity(itemId: string, record: unknown, mutator?: (data: Record<string, unknown>) => void) {
  const data = goodData() as unknown as Record<string, unknown>;
  if (mutator) mutator(data);
  const brief = fidelityBrief(itemId, record, data)!;
  const withFidelity = {
    ...data,
    fidelity: {
      brief_sha256: brief.brief_sha256,
      ...VERDICT_A,
    },
  };
  return {
    brief,
    plan: {
      item: itemId,
      handling: 'handled',
      slots: { plan: [{ data: withFidelity }] },
    },
  };
}

async function setupWorkspace() {
  const root = await mkdtemp(join(tmpdir(), 'cc-carry-plans-'));
  const sourceDir = join(root, 'run1');
  const targetDir = join(root, 'run2');
  const sourcePlans = join(root, 'plans1');
  const targetPlans = join(root, 'plans2');
  const sourceBriefs = join(root, 'briefs1');
  const targetBriefs = join(root, 'briefs2');
  await mkdir(sourceDir, { recursive: true });
  await mkdir(targetDir, { recursive: true });
  await mkdir(sourcePlans, { recursive: true });
  await mkdir(sourceBriefs, { recursive: true });

  const items = [
    { id: 'doc:c1', fields: { autoid: '100000000000000001', title: '用例1', recomposition: { record: RECORD_A } } },
    { id: 'doc:c2', fields: { autoid: '100000000000000002', title: '用例2', recomposition: { record: RECORD_A } } },
    { id: 'doc:c3', fields: { autoid: '100000000000000003', title: '用例3', recomposition: { record: RECORD_A } } },
    { id: 'doc:c4', fields: { autoid: '100000000000000004', title: '用例4', recomposition: { record: RECORD_A } } },
    { id: 'doc:c5', fields: { autoid: '100000000000000005', title: '用例5', recomposition: { record: RECORD_A } } },
  ];
  const common = { product: 'orbit', build: 'Rel_ORBIT_1', root: 'e'.repeat(64), sources: makeSources() };
  await writeFile(join(sourceDir, 'run.json'), JSON.stringify({ ...common, run: SOURCE_RUN, items }, null, 2));
  await writeFile(
    join(targetDir, 'run.json'),
    JSON.stringify({ ...common, run: TARGET_RUN, parameters: { exclude: ['100000000000000003'] }, items }, null, 2),
  );

  const p1 = makePlanWithFidelity('doc:c1', RECORD_A);
  const p1Bytes = Buffer.from(JSON.stringify(p1.plan, null, 2) + '\n');
  await writeFile(join(sourcePlans, '00.json'), p1Bytes);
  const b1Path = briefFile(sourceBriefs, '00', p1.brief.brief_sha256);
  const v1Path = verdictFile(sourceBriefs, '00', p1.brief.brief_sha256);
  await writeFile(b1Path, JSON.stringify(p1.brief, null, 2) + '\n');
  await writeFile(v1Path, JSON.stringify(VERDICT_A, null, 2) + '\n');

  const p2 = makePlanWithFidelity('doc:c2', RECORD_A);
  await writeFile(join(sourcePlans, '01.json'), JSON.stringify(p2.plan, null, 2) + '\n');

  const p3 = makePlanWithFidelity('doc:c3', RECORD_A);
  await writeFile(join(sourcePlans, '02.json'), JSON.stringify(p3.plan, null, 2) + '\n');

  const p4 = makePlanWithFidelity('doc:c4', RECORD_A);
  (p4.plan.slots.plan[0].data.fidelity as Record<string, unknown>).brief_sha256 = 'f'.repeat(64);
  await writeFile(join(sourcePlans, '03.json'), JSON.stringify(p4.plan, null, 2) + '\n');

  return { root, sourceDir, targetDir, sourcePlans, targetPlans, sourceBriefs, targetBriefs, p1, p1Bytes };
}

test('a plan that the audit of an earlier release let go is carried without that judgment and audited anew', async () => {
  const w = await setupWorkspace(), prevCwd = process.cwd();
  process.chdir(w.root);
  try {
    for (const [name, item, form] of [['00.json', 'doc:c1', '1.7.0'], ['03.json', 'doc:c4', '1.6.0']] as const) {
      const { plan } = makePlanWithFidelity(item, RECORD_A), data = plan.slots.plan[0]!.data, { fidelity, ...rest } = data;
      fidelity.brief_sha256 = earlierBriefDigest(form, item, RECORD_A, rest)!;
      await writeFile(join(w.sourcePlans, name), JSON.stringify(plan, null, 2) + '\n');
    }
    const out = await carryPlansRun({ source: 'run1', target: 'run2', sourcePlans: 'plans1', plans: 'plans2', rework: ['100000000000000002'] });
    assert.deepEqual([out.carried.map((one) => [one.item, one.fidelity]), out.needs_recheck], [[['doc:c1', 'stripped'], ['doc:c4', 'stripped']], ['plans2/00.json', 'plans2/03.json']]);
  } finally { process.chdir(prevCwd); }
});

test('carry-plans selectively carries verified unchanged plans and fidelity artifacts with post-write SHA-256 verification', async () => {
  const w = await setupWorkspace();
  const prevCwd = process.cwd();
  process.chdir(w.root);
  try {
    const out = await carryPlansRun({
      source: 'run1',
      target: 'run2',
      sourcePlans: 'plans1',
      plans: 'plans2',
      sourceBriefs: 'briefs1',
      briefs: 'briefs2',
      rework: ['100000000000000002'],
    });
    assert.equal(out.schema, 'carry-plans@1');
    assert.equal(out.source_run, SOURCE_RUN);
    assert.equal(out.target_run, TARGET_RUN);
    assert.deepEqual(out.skipped.rework, ['100000000000000002']);
    assert.deepEqual(out.skipped.excluded, ['100000000000000003']);
    assert.deepEqual(out.needs_recheck, ['plans2/03.json']);

    assert.equal(out.carried.length, 2);
    const c1Entry = out.carried.find((c) => c.item === 'doc:c1');
    assert.ok(c1Entry);
    assert.equal(c1Entry.fidelity, 'reused');
    assert.equal(c1Entry.sha256, shaHex(w.p1Bytes));
    assert.equal(c1Entry.verified, true);
    assert.equal(c1Entry.brief_verified, true);
    assert.equal(c1Entry.verdict_verified, true);
    assert.deepEqual(await readFile(join(w.targetPlans, '00.json')), w.p1Bytes);

    const c4Entry = out.carried.find((c) => c.item === 'doc:c4');
    assert.ok(c4Entry);
    assert.equal(c4Entry.fidelity, 'stripped');
    assert.equal(c4Entry.verified, true);
    const c4Disk = JSON.parse(await readFile(join(w.targetPlans, '03.json'), 'utf8'));
    assert.equal(c4Disk.slots.plan[0].data.fidelity, undefined, 'stale fidelity must be stripped');
    assert.equal(c4Entry.sha256, shaHex(await readFile(join(w.targetPlans, '03.json'))));

    assert.deepEqual((await readdir(w.targetPlans)).sort(), ['00.json', '03.json']);
    const briefFiles = (await readdir(w.targetBriefs)).sort();
    assert.equal(briefFiles.length, 2);
    assert.ok(briefFiles.some((n) => n.endsWith('.brief.json')));
    assert.ok(briefFiles.some((n) => n.endsWith('.verdict.json')));
  } finally {
    process.chdir(prevCwd);
    await rm(w.root, { recursive: true, force: true });
  }
});

test('a judgment that found something goes along with a plan only where the case is named as one whose plan goes on with it', async () => {
  const w = await setupWorkspace(), prevCwd = process.cwd();
  process.chdir(w.root);
  try {
    const file = join(w.sourcePlans, '00.json'), plan = JSON.parse(await readFile(file, 'utf8')) as { slots: { plan: Array<{ data: { fidelity: { steps: Array<{ verdict: string }> } } }> } };
    plan.slots.plan[0]!.data.fidelity.steps[0]!.verdict = 'changed';
    await writeFile(file, JSON.stringify(plan, null, 2) + '\n');
    for (const [n, advised, said] of [[1, undefined, 'stripped'], [2, ['100000000000000004'], 'stripped'], [3, ['100000000000000001'], 'reused']] as const) {
      const out = await carryPlansRun({ source: 'run1', target: 'run2', sourcePlans: 'plans1', plans: `plans_${n}`, rework: ['100000000000000002'], ...(advised ? { advised } : {}) }), own = out.carried.find((one) => one.item === 'doc:c1')!;
      const kept = (JSON.parse(await readFile(join(w.root, `plans_${n}`, '00.json'), 'utf8')) as typeof plan).slots.plan[0]!.data.fidelity;
      assert.deepEqual([own.fidelity, kept?.steps[0]!.verdict], [said, said === 'reused' ? 'changed' : undefined], String(advised));
    }
  } finally { process.chdir(prevCwd); }
});

test('carry-plans fails closed on mismatched build or sources, changed item spec, collisions, symlinks, escapes, or SHA readback mismatch', async () => {
  const w = await setupWorkspace();
  const prevCwd = process.cwd();
  process.chdir(w.root);
  try {
    const run2BadBuild = JSON.parse(await readFile(join(w.targetDir, 'run.json'), 'utf8'));
    run2BadBuild.build = 'Rel_ORBIT_2';
    await writeFile(join(w.targetDir, 'run.json'), JSON.stringify(run2BadBuild));
    await assert.rejects(carryPlansRun({ source: 'run1', target: 'run2', sourcePlans: 'plans1', plans: 'plans_bad_build' }), /build|构建/);
    await assert.rejects(readdir(join(w.root, 'plans_bad_build')));

    run2BadBuild.build = 'Rel_ORBIT_1';
    run2BadBuild.product = 'other-product';
    await writeFile(join(w.targetDir, 'run.json'), JSON.stringify(run2BadBuild));
    await assert.rejects(carryPlansRun({ source: 'run1', target: 'run2', sourcePlans: 'plans1', plans: 'plans_bad_product' }), /product|产品/);

    // Decision 260: plans are carried between runs of one product and build whatever knowledge roots they locked.
    run2BadBuild.product = 'orbit';
    run2BadBuild.root = '9'.repeat(64);
    await writeFile(join(w.targetDir, 'run.json'), JSON.stringify(run2BadBuild));
    assert.ok((await carryPlansRun({ source: 'run1', target: 'run2', sourcePlans: 'plans1', plans: 'plans_other_root' })).carried.length > 0);

    // Decision 260: plans are carried between runs of one product and build even when bed document revisions change; Hub re-checks every carried plan against target's bound documents at merge.
    run2BadBuild.root = 'e'.repeat(64);
    run2BadBuild.sources[1].reference = 'src:' + '0'.repeat(64);
    run2BadBuild.sources[2].reference = 'src:' + '1'.repeat(64);
    run2BadBuild.sources[3].reference = 'src:' + '2'.repeat(64);
    await writeFile(join(w.targetDir, 'run.json'), JSON.stringify(run2BadBuild));
    assert.ok((await carryPlansRun({ source: 'run1', target: 'run2', sourcePlans: 'plans1', plans: 'plans_other_docs' })).carried.length > 0);

    run2BadBuild.sources = makeSources();
    run2BadBuild.parameters = { scope: { words: '只要 1 号', cases: ['100000000000000001', '100000000000000004'] } };
    run2BadBuild.items[3].fields.recomposition = { record: { ...RECORD_A, traceability: { source_atoms: [...RECORD_A.traceability.source_atoms, { id: 'a3', kind: 'action', text: '新增动作' }] } } };
    await writeFile(join(w.targetDir, 'run.json'), JSON.stringify(run2BadBuild));
    const scopedOut = await carryPlansRun({ source: 'run1', target: 'run2', sourcePlans: 'plans1', plans: 'plans_scoped' });
    assert.deepEqual(scopedOut.skipped.spec_changed, ['100000000000000004']);
    assert.ok(scopedOut.skipped.out_of_scope.includes('100000000000000002'));
    assert.deepEqual((await readdir(join(w.root, 'plans_scoped'))).sort(), ['00.json']);

    run2BadBuild.parameters = { scope: { words: '只要 1 号', cases: ['100000000000000001', '100000000000000004'] }, exclude: ['100000000000000004'] };
    await writeFile(join(w.targetDir, 'run.json'), JSON.stringify(run2BadBuild));
    const scopedExcludedOut = await carryPlansRun({ source: 'run1', target: 'run2', sourcePlans: 'plans1', plans: 'plans_scoped_excluded' });
    assert.ok(scopedExcludedOut.skipped.excluded.includes('100000000000000004'), JSON.stringify(scopedExcludedOut.skipped));
    assert.ok(scopedExcludedOut.skipped.out_of_scope.includes('100000000000000002'));
    assert.deepEqual((await readdir(join(w.root, 'plans_scoped_excluded'))).sort(), ['00.json']);

    await assert.rejects(carryPlansRun({ source: 'run1', target: 'run2', sourcePlans: 'plans1', plans: 'plans_scoped' }), (e: any) => e instanceof CallFailure && e.category === 'occupied' && /已经存在/.test(e.fact));

    await symlink(join(w.sourcePlans, '00.json'), join(w.sourcePlans, 'link.json'));
    await assert.rejects(carryPlansRun({ source: 'run1', target: 'run2', sourcePlans: 'plans1', plans: 'plans_sym' }), /符号链接/);
    await rm(join(w.sourcePlans, 'link.json'));

    await assert.rejects(carryPlansRun({ source: 'run1', target: 'run2', sourcePlans: 'plans1', plans: '../outside' }), /超出当前工作目录/);

    const tamperedIo: CarryIo = {
      readBack: async () => Buffer.from('tampered'),
    };
    await assert.rejects(carryPlansRun({ source: 'run1', target: 'run2', sourcePlans: 'plans1', plans: 'plans_sha_fail' }, tamperedIo), (e: any) => e instanceof CallFailure && e.category === 'temporarily_unavailable' && /SHA-256/.test(e.fact));
  } finally {
    process.chdir(prevCwd);
    await rm(w.root, { recursive: true, force: true });
  }
});

test('carry-plans normalizes stored Chinese fidelity model_disclosure and model_judgment markers on renew', async () => {
  const w = await setupWorkspace();
  const prevCwd = process.cwd();
  process.chdir(w.root);
  try {
    const data = goodData() as unknown as Record<string, unknown>;
    const brief = fidelityBrief('doc:c1', RECORD_A, data)!;
    const verdict = {
      steps: [{
        n: 'a2',
        verdict: 'preserved',
        step_indices: [1],
        rationale: '第 1 步实现原始动作',
        model_judgment: {
          status: '未确认',
          decided_by: '模型',
          model_version: 'plumb-test-v1',
          task: 'choice',
          choice: 'preserved',
          confidence: 0.9,
        },
      }],
      disclosure: '合成说明：第 1 步覆盖原始动作。',
      model_disclosure: {
        status: '未确认',
        decided_by: '模型',
        model_version: 'plumb-test-v1',
      },
    };
    const plan = {
      item: 'doc:c1',
      handling: 'handled',
      slots: { plan: [{ data: { ...data, fidelity: { brief_sha256: brief.brief_sha256, ...verdict } } }] },
    };
    await writeFile(join(w.sourcePlans, '00.json'), JSON.stringify(plan, null, 2) + '\n');
    await writeFile(briefFile(w.sourceBriefs, '00', brief.brief_sha256), JSON.stringify(brief, null, 2) + '\n');
    await writeFile(verdictFile(w.sourceBriefs, '00', brief.brief_sha256), JSON.stringify(verdict, null, 2) + '\n');

    const out = await carryPlansRun({
      source: 'run1',
      target: 'run2',
      sourcePlans: 'plans1',
      plans: 'plans_norm',
      sourceBriefs: 'briefs1',
      briefs: 'briefs_norm',
      rework: ['100000000000000002', '100000000000000004'],
    });
    const c1 = out.carried.find((c) => c.item === 'doc:c1');
    assert.ok(c1);
    assert.equal(c1.fidelity, 'reused');
    const carriedPlan = JSON.parse(await readFile(join(w.root, 'plans_norm', '00.json'), 'utf8'));
    const f = carriedPlan.slots.plan[0].data.fidelity;
    assert.equal(f.model_disclosure.status, 'unconfirmed');
    assert.equal(f.model_disclosure.decided_by, 'model');
    assert.equal(f.steps[0].model_judgment.status, 'unconfirmed');
    assert.equal(f.steps[0].model_judgment.decided_by, 'model');

    const carriedVerdict = JSON.parse(await readFile(verdictFile(join(w.root, 'briefs_norm'), '00', brief.brief_sha256), 'utf8'));
    assert.equal(carriedVerdict.model_disclosure.status, 'unconfirmed');
    assert.equal(carriedVerdict.model_disclosure.decided_by, 'model');
    assert.equal(carriedVerdict.steps[0].model_judgment.status, 'unconfirmed');
    assert.equal(carriedVerdict.steps[0].model_judgment.decided_by, 'model');
  } finally {
    process.chdir(prevCwd);
    await rm(w.root, { recursive: true, force: true });
  }
});
