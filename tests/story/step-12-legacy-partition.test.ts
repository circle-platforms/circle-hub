// A synthetic legacy runner exposes partition primitives directly as methods of the device.
// The original text leaves the partition unnamed and the actor to the script. Accept that
// cited requirement through a real recomposition, freeze the typed method contract in the
// plan run, and independently verify the workbook through the Hub and its story gateway.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coreModel } from '../../packs/workflow/case-compile/testing/workbook-model.ts';
import { sha256Hex } from '../../hub/records/api.ts';
import {
  COMPILE_SKIP, GOOD_STEP, autoids, closeCompileBed, openCompileBed, standardCases,
  type Compile, type SubmitAnswer,
} from './support/compile.ts';

const marker = { segment: { named: false }, identity: { from_plan: true } };

function itemResult(answer: SubmitAnswer, item: string) {
  assert.ok(answer.result, JSON.stringify(answer.errors));
  const found = Object.values(answer.result.partitions).flat().find(row => row.item === item);
  assert.ok(found, item);
  return found;
}

function checkedCases(answer: SubmitAnswer, compile: Compile): string[] {
  assert.ok(answer.result, JSON.stringify(answer.errors));
  // During repair the submission is accepted even when the individual checks are unsatisfied.
  const checks = ['contract_methods', 'bed_addresses', 'commands_known', 'expected_grounded', 'scenario_kept'];
  const accepted = new Set(answer.result.partitions.accepted.filter(row =>
    checks.every(key => row.requirements.some(r => r.requirement === key && r.status === 'satisfied'))
  ).map(row => row.item));
  return compile.cases.flatMap(one => one.autoid && accepted.has(compile.items.get(one.autoid)!) ? [one.autoid] : []);
}

test('S12 Legacy unnamed partition methods retain their accepted context and share a verified workbook with an ordinary case', { skip: COMPILE_SKIP, timeout: 280_000 }, async () => {
  const bed = await openCompileBed({ legacyPartitionMethods: true });
  try {
    const ids = autoids(3), cases = standardCases(ids);
    const config = 'Configure health in an unnamed partition, with the identity selected by the script';
    const query = 'Query health in an unnamed partition, with the identity selected by the script';
    cases[0] = { ...cases[0]!, title: config, unnamedPartitionQuote: config };
    cases[1] = { ...cases[1]!, title: query, unnamedPartitionQuote: query, step: 'show health pool-a' };
    const booking = (await bed.book()).run;

    // The source citation is accepted by the real recompose pack. The wrong global cleanup
    // and a lost plan-to-record binding still keep their respective cases out of acceptance.
    const initial = await bed.startCompile({ cases, booking });
    assert.ok(initial.recomposition, JSON.stringify(initial.recomposing?.out ?? initial.started.errors));
    assert.ok(initial.planRun, JSON.stringify(initial.started.errors));
    for (const spec of cases.slice(0, 2)) {
      const item = initial.started.run!.items.find(one => one.id === initial.items.get(spec.autoid!));
      const fields = item?.fields as { recomposition?: { record?: { execution_context?: { quote: string; depth: number; segment: unknown; identity: unknown } } }; path?: string[] } | undefined;
      const claim = fields?.recomposition?.record?.execution_context;
      assert.ok(claim, 'the plan run has the accepted recomposition of this case');
      assert.deepEqual({ segment: claim.segment, identity: claim.identity }, marker);
      assert.equal(claim.quote, spec.unnamedPartitionQuote);
      assert.equal(fields?.path?.[claim.depth], spec.unnamedPartitionQuote);
    }
    const refused = await bed.handIn(initial, {
      [ids[0]!]: { deviceMethod: 'cmd_seg_config', cleanupMethod: 'cmd_config' },
      [ids[1]!]: { deviceMethod: 'cmd_seg_enable', cleanup: false, omitRecompositionBinding: true },
    });
    assert.deepEqual(checkedCases(refused, initial), [ids[2]]);
    const wrongRoute = itemResult(refused, initial.items.get(ids[0]!)!);
    assert.ok(wrongRoute.requirements.some(requirement => requirement.requirement === 'commands_known' && requirement.status === 'unsatisfied' && requirement.layers.some(layer => layer.verdict === 'fail')), JSON.stringify(wrongRoute));
    const missingBinding = itemResult(refused, initial.items.get(ids[1]!)!);
    assert.ok(missingBinding.requirements.some(requirement => requirement.requirement === 'commands_known' && requirement.status !== 'satisfied' && requirement.layers.some(layer => layer.verdict === 'inconc')), JSON.stringify(missingBinding));
    assert.equal(bed.gateway.submissions.length, 0, 'no device execution was sent for the rejected plans');

    // Reuse the same accepted source and recomposition, now with the contract-permitted
    // partition primitives. The ordinary case has no scope declaration of its own.
    const compile = await bed.startCompile({ cases, booking, reuse: initial, predecessor: initial.planRun });
    const answer = await bed.handIn(compile, {
      [ids[0]!]: { deviceMethod: 'cmd_seg_config' },
      [ids[1]!]: { deviceMethod: 'cmd_seg_enable', cleanup: false },
    });
    assert.deepEqual(checkedCases(answer, compile), ids, JSON.stringify(answer.errors));
    for (const [i, id] of ids.entries()) {
      const result = itemResult(answer, compile.items.get(id)!);
      const commands = result.requirements.find(requirement => requirement.requirement === 'commands_known');
      assert.equal(commands?.status, 'satisfied');
      const data = commands!.claims.find(claim => claim.statement.verdict === 'pass' && claim.statement.data?.command_catalog)?.statement.data;
      assert.ok(data, 'the locked command tree produced an accepted claim');
      if (i < 2) assert.deepEqual(data.execution_context, marker);
      else assert.equal(Object.hasOwn(data, 'execution_context'), false);
    }

    // Generate the actual workbook from frozen accepted plans. Check that each source
    // command is written with its own method and that the Hub's independent workbook
    // proof has no named managed-session receipt.
    const verification = await bed.verify(compile);
    const model = coreModel(verification.workbook), methods = new Map<string, string>();
    let current: string | undefined;
    for (const row of model.sheets[0]!.rows) {
      const cell = (column: string) => row.cells.find(one => one.reference === column + row.number)?.text ?? '';
      if (ids.includes(cell('A'))) current = cell('A');
      if (!current) continue;
      const spec = cases.find(one => one.autoid === current)!;
      if (cell('G').includes(spec.step ?? GOOD_STEP)) methods.set(current, cell('F'));
    }
    assert.deepEqual([...methods], [[ids[0], 'cmd_seg_config'], [ids[1], 'cmd_seg_enable'], [ids[2], 'configure']]);
    const workbookDigest = sha256Hex(verification.workbook);
    assert.ok(verification.submitted.result, JSON.stringify(verification.submitted.errors));
    const proofs = Object.values(verification.submitted.result.partitions).flat()
      .flatMap(row => row.requirements.filter(requirement => requirement.requirement === 'workbook_verified'))
      .flatMap(requirement => requirement.claims)
      .filter(claim => claim.statement.verdict === 'pass' && claim.statement.data?.sha256 === workbookDigest);
    assert.ok(proofs.length > 0, JSON.stringify(verification.submitted.errors));
    for (const proof of proofs) {
      assert.deepEqual(proof.statement.data!.autoids, ids);
      assert.equal(Object.hasOwn(proof.statement.data!, 'execution_contexts'), false);
    }
    const job = await bed.settle(verification);
    assert.equal(job.ended, 'done');
    assert.deepEqual(job.items, ids);
    assert.deepEqual(job.rows?.map(row => [row.item, row.verdict]), ids.map(id => [id, 'pass']));
    assert.ok(job.rows!.every(row => !Object.hasOwn(row, 'execution_contexts')));
    assert.equal(bed.gateway.submissions.length, 1);
    assert.deepEqual(bed.gateway.submissions[0]!.ids, ids);
    assert.deepEqual(bed.gateway.submissions[0]!.payload, verification.workbook);
  } finally {
    await closeCompileBed();
  }
});
