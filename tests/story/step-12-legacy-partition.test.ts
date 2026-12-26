// A synthetic legacy runner exposes partition primitives directly as methods of the device.
// The original text leaves the partition unnamed and the actor to the script. Accept that
// cited requirement through a real recomposition, freeze the typed method contract in the
// plan run, and independently verify the workbook through the Hub and its story gateway.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coreModel } from '../../packs/workflow/case-compile/testing/workbook-model.ts';
import { sha256Hex } from '../../hub/records/api.ts';
import {
  COMPILE_SKIP, ENGINEER_CHANGE, ENGINEER_READ, ENGINEER_UNAUTHORIZED_READ, GOOD_STEP, PREPARATION,
  autoids, closeCompileBed, openCompileBed, standardCases,
  type Compile, type PlanChoice, type SubmitAnswer,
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

test('S12 Engineering commands of a case in the anonymous global scope are held to the checks of their own step, on each device, and share its verified workbook', { skip: COMPILE_SKIP, timeout: 420_000 }, async () => {
  const bed = await openCompileBed({ legacyPartitionMethods: true, legacyRoutePeer: true, legacyEngineerReads: true });
  try {
    const ids = autoids(9), cases = standardCases(ids);
    const global = { segment: null, identity: { from_plan: true } };
    const extra = (line = ENGINEER_READ, object = 'widget-seat', cleanup = false): NonNullable<PlanChoice['extraDeviceCall']> => ({
      step: { object, method: 'cmd_eng', args: [line], keywords: {}, ...(cleanup ? { cleanup: true } : {}) },
    });
    const config: PlanChoice = { step: GOOD_STEP, deviceMethod: 'cmd_config', extraDeviceCall: extra() };
    const query = 'show health pool-a';
    const choices: PlanChoice[] = [
      config,
      { step: query, deviceMethod: 'cmd_enable', cleanup: false, extraDeviceCall: extra() },
      { step: ENGINEER_READ, deviceMethod: 'cmd_eng', cleanup: false },
      { ...config, extraDeviceCall: extra(ENGINEER_READ, 'widget-peer-seat') },
      { ...config, extraDeviceCall: extra(ENGINEER_CHANGE) },
      { ...config, extraDeviceCall: extra(ENGINEER_READ, 'widget-seat', true) },
      { ...config, extraDeviceCall: extra(ENGINEER_UNAUTHORIZED_READ) },
      { ...config, deviceMethod: 'cmd_seg_config' },
      { ...config, extraDeviceCall: { ...extra(), unlinked: true } },
    ];
    for (const [i, choice] of choices.entries()) {
      const title = i === 7 ? 'Operate in an unnamed partition with the identity selected by the script' : 'Operate in the global scope with the identity selected by the script';
      const lines = [choice.step!, ...(choice.extraDeviceCall ? choice.extraDeviceCall.step.args : [])];
      cases[i] = { ...cases[i]!, title, step: lines.join('\n'), ...(i === 7 ? { unnamedPartitionQuote: title } : { globalFromPlanQuote: title }) };
    }
    const booked = await bed.book();
    assert.equal(booked.answer.isError, false, booked.answer.text);
    const initial = await bed.startCompile({ cases, booking: booked.run });
    assert.ok(initial.recomposition, JSON.stringify(initial.recomposing?.out ?? initial.started.errors));
    assert.ok(initial.planRun, JSON.stringify(initial.started.errors));
    // Each call is taken from real authored actions. Only the last plan
    // deliberately leaves its engineering action unlinked to its frozen atom.
    for (const [i, id] of ids.entries()) {
      const fields = initial.started.run!.items.find(item => item.id === initial.items.get(id))!.fields as {
        execution_context?: unknown;
        path: string[];
        recomposition?: { record?: { execution_context?: { segment: unknown; identity: unknown; depth: number; quote: string }; traceability?: { source_atoms: Array<{ kind: string; text: string }> } } };
      };
      assert.equal(Object.hasOwn(fields, 'execution_context'), false);
      const record = fields.recomposition?.record;
      const claim = record?.execution_context;
      assert.ok(claim);
      assert.deepEqual({ segment: claim.segment, identity: claim.identity }, i === 7 ? marker : global);
      assert.equal(fields.path[claim.depth], claim.quote);
      assert.equal(claim.quote, cases[i]!.title);
      assert.deepEqual(record?.traceability?.source_atoms.filter(atom => atom.kind === 'action').map(atom => atom.text.trim()), cases[i]!.step!.split('\n'));
    }

    const plans = Object.fromEntries(ids.map((id, i) => [id, choices[i]!]));
    const answer = await bed.handIn(initial, plans);
    // The scope says nothing of the devices of a case or of the level of its commands: an
    // engineering call may be its only action, go to the other DUT, and change something.
    const acceptedIds = ids.slice(0, 5);
    assert.deepEqual(checkedCases(answer, initial), acceptedIds, JSON.stringify(answer));
    // What stays refused is refused for itself: an action of the author that only the cleanup
    // carries out, a command outside the exact effect grant, and a command in the global session
    // behind the first one of a partition, which this executor does not take.
    for (const [index, id] of ids.slice(5, 8).entries()) {
      const row = itemResult(answer, initial.items.get(id)!);
      const commands = row.requirements.find(requirement => requirement.requirement === 'commands_known');
      assert.ok(commands && commands.status !== 'satisfied' && commands.layers.some(layer => layer.verdict !== 'pass'), JSON.stringify(row));
      const problems = commands.claims.flatMap(value => (value.statement.data?.problems ?? []) as Array<{ pointer: string; verdict?: string; document?: string }>);
      const pointer = ['/steps', '/steps/1/args/0', '/steps/1/method'][index];
      assert.ok(problems.some(problem => problem.pointer === pointer && problem.verdict === 'fail'), JSON.stringify(row));
    }
    // A read that names no action of the author is one the writer added, which is allowed. The action of the author that it leaves without a step is missed all the same.
    const unlinked = itemResult(answer, initial.items.get(ids[8]!)!), open = unlinked.requirements.filter(requirement => requirement.status !== 'satisfied');
    assert.deepEqual(open.map(requirement => requirement.requirement), ['scenario_kept', 'workbook_verified'], 'the workbook is not made yet');
    assert.ok(open[0]!.claims.some(claim => (claim.statement as { code?: string }).code === 'case-compile.author_step_unreferenced'), JSON.stringify(open[0]));
    assert.equal(bed.gateway.submissions.length, 0);

    const compile = await bed.startCompile({ cases, booking: booked.run, exclude: ids.slice(5), reuse: initial, predecessor: initial.planRun });
    assert.equal(compile.subject, initial.subject);
    assert.equal(compile.recomposition?.resultRef, initial.recomposition.resultRef);
    const accepted = await bed.handIn(compile, plans);
    assert.deepEqual(checkedCases(accepted, compile), acceptedIds, JSON.stringify(accepted));
    for (const [i, id] of acceptedIds.entries()) {
      const row = itemResult(accepted, compile.items.get(id)!);
      const commands = row.requirements.find(requirement => requirement.requirement === 'commands_known');
      const claim = commands?.claims.find(value => value.statement.verdict === 'pass' && value.statement.data?.command_catalog);
      const data = claim?.statement.data;
      assert.ok(data, JSON.stringify(row));
      assert.deepEqual(data.execution_context, global);
      const catalog = data.command_catalog as { policy?: { read_only: string[] }; entries: Array<{ words: string[]; signatures: Array<{ reference: string; access?: { name: string } }> }> };
      assert.ok(catalog.policy?.read_only.includes('/commands/show'));
      const [first, second] = (choices[i]!.extraDeviceCall?.step.args[0] ?? choices[i]!.step!).split(' ');
      const entry = catalog.entries.find(candidate => candidate.words.join(' ') === `${first} ${second}`);
      assert.ok(entry);
      assert.equal(entry.signatures.length, 1);
      assert.equal(entry.signatures[0]!.access?.name, 'CLI_LEVEL_ENGINEER');
      const identity = (data.command_identities as Array<{ path: string; signature: string }>).find(candidate => candidate.path === `/commands/${first}/${second}`);
      assert.equal(identity?.signature, entry.signatures[0]!.reference);
    }

    // Independent verification uses exactly the plan's frozen typed authority.
    const verification = await bed.verify(compile);
    const pinned = async (run: string) => ((await bed.runRecord(run)).sources as Array<{ slot: string; reference: string }>)
      .filter(source => ['contract', 'profile', 'inventory'].includes(source.slot))
      .map(source => [source.slot, source.reference]).sort();
    const sources = await pinned(compile.planRun);
    assert.equal(sources.length, 3);
    assert.deepEqual(await pinned(verification.run), sources);
    const calls = new Map<string, string[][]>();
    let current: string | undefined;
    for (const row of coreModel(verification.workbook).sheets[0]!.rows) {
      const cell = (column: string) => row.cells.find(one => one.reference === column + row.number)?.text ?? '';
      if (ids.includes(cell('A'))) current = cell('A');
      if (!current || !['widget-seat', 'widget-peer-seat'].includes(cell('E'))) continue;
      const rows = calls.get(current) ?? [];
      rows.push([cell('E'), cell('F'), cell('G')]);
      calls.set(current, rows);
    }
    const set = ['widget-seat', 'cmd_config', GOOD_STEP], undo = ['widget-seat', 'cmd_config', 'no widget health interval pool-a'], read = ['widget-seat', 'cmd_eng', ENGINEER_READ];
    assert.deepEqual([...calls], [
      [ids[0], [...PREPARATION.map(call => [call.object, call.method, call.args[0]]), set, read, undo]],
      [ids[1], [['widget-seat', 'cmd_enable', query], read]],
      [ids[2], [read]],
      [ids[3], [set, ['widget-peer-seat', 'cmd_eng', ENGINEER_READ], undo]],
      [ids[4], [set, ['widget-seat', 'cmd_eng', ENGINEER_CHANGE], undo]],
    ]);
    const digest = sha256Hex(verification.workbook);
    assert.ok(verification.submitted.result, JSON.stringify(verification.submitted.errors));
    const proofs = Object.values(verification.submitted.result.partitions).flat()
      .flatMap(row => row.requirements.filter(requirement => requirement.requirement === 'workbook_verified'))
      .flatMap(requirement => requirement.claims)
      .filter(claim => claim.statement.verdict === 'pass' && claim.statement.data?.sha256 === digest);
    assert.ok(proofs.length > 0, JSON.stringify(verification.submitted.errors));
    for (const proof of proofs) {
      assert.deepEqual(proof.statement.data!.autoids, acceptedIds);
      assert.equal(Object.hasOwn(proof.statement.data!, 'execution_contexts'), false);
    }
    const job = await bed.settle(verification);
    assert.equal(job.ended, 'done');
    assert.deepEqual(job.items, acceptedIds);
    assert.deepEqual(job.rows?.map(row => [row.item, row.verdict]), acceptedIds.map(id => [id, 'pass']));
    assert.ok(job.rows!.every(row => !Object.hasOwn(row, 'execution_contexts')));
    assert.equal(bed.gateway.submissions.length, 1);
    assert.deepEqual(bed.gateway.submissions[0]!.ids, acceptedIds);
    assert.deepEqual(bed.gateway.submissions[0]!.payload, verification.workbook);
  } finally {
    await closeCompileBed();
  }
});

// The same historical runner also has global primitives. A cited anonymous
// global intent is a planned route, not proof of a named actor or a session.
// Keep the original author's concrete declaration authoritative.
test('S12 Legacy anonymous global methods keep their route and reject cross-scope, cross-device and named-identity calls', { skip: COMPILE_SKIP, timeout: 420_000 }, async () => {
  const bed = await openCompileBed({ legacyPartitionMethods: true, legacyRoutePeer: true });
  try {
    const ids = autoids(5), cases = standardCases(ids);
    const global = { segment: null, identity: { from_plan: true } };
    const config = 'Configure health in the global scope, with the identity selected by the script';
    const query = 'Query health in the global scope, with the identity selected by the script';
    const peer = 'Configure the other device in the global scope, with the identity selected by the script';
    const named = { segment: null, identity: 'synthetic-operator' };
    cases[0] = { ...cases[0]!, title: config, globalFromPlanQuote: config };
    cases[1] = { ...cases[1]!, title: query, globalFromPlanQuote: query, step: 'show health pool-a' };
    cases[3] = { ...cases[3]!, title: peer, globalFromPlanQuote: peer };
    cases[4] = { ...cases[4]!, title: 'Configure health in the global scope as synthetic-operator', authoredExecutionContext: named };
    const booked = await bed.book();
    assert.equal(booked.answer.isError, false, booked.answer.text);
    const initial = await bed.startCompile({ cases, booking: booked.run });
    assert.ok(initial.recomposition, JSON.stringify(initial.recomposing?.out ?? initial.started.errors));
    assert.ok(initial.planRun, JSON.stringify(initial.started.errors));
    const fieldsOf = (id: string) => initial.started.run!.items.find(item => item.id === initial.items.get(id))!.fields as {
      execution_context?: unknown;
      path: string[];
      recomposition?: { record?: { execution_context?: { segment: unknown; identity: unknown; depth: number; quote: string } } };
    };
    for (const i of [0, 1, 3]) {
      const fields = fieldsOf(ids[i]!);
      assert.equal(Object.hasOwn(fields, 'execution_context'), false);
      const claim = fields.recomposition?.record?.execution_context;
      assert.ok(claim);
      assert.deepEqual({ segment: claim.segment, identity: claim.identity }, global);
      assert.equal(claim.quote, cases[i]!.globalFromPlanQuote);
      assert.equal(fields.path[claim.depth], claim.quote);
    }
    assert.equal(Object.hasOwn(fieldsOf(ids[2]!), 'execution_context'), false);
    assert.equal(fieldsOf(ids[2]!).recomposition?.record?.execution_context, undefined);
    assert.deepEqual(fieldsOf(ids[4]!).execution_context, named);

    // All methods and both devices really are registered. No failure is caused
    // by an unavailable method name: a partition cleanup of a global call, a
    // partition query for a global case, a cleanup sent to a DUT that was not
    // configured, and an actual named identity for which this legacy
    // environment has no managed authorization.
    const refused = await bed.handIn(initial, {
      [ids[0]!]: { deviceMethod: 'cmd_config', cleanupMethod: 'cmd_seg_config' },
      [ids[1]!]: { deviceMethod: 'cmd_seg_enable', cleanup: false },
      [ids[3]!]: { deviceMethod: 'cmd_config', cleanupObject: 'widget-peer-seat' },
      [ids[4]!]: { deviceMethod: 'cmd_config' },
    });
    assert.deepEqual(checkedCases(refused, initial), [ids[2]]);
    for (const i of [0, 1, 3, 4]) {
      const row = itemResult(refused, initial.items.get(ids[i]!)!);
      const commands = row.requirements.find(requirement => requirement.requirement === 'commands_known');
      assert.ok(commands && commands.status !== 'satisfied', JSON.stringify(row));
      // The two mismatching cleanups are concrete conflicts, with the scope and with the
      // device that was configured. A missing identity or route may be unknown.
      if (i === 0 || i === 3) assert.ok(commands.layers.some(layer => layer.verdict === 'fail'), JSON.stringify(row));
    }
    assert.equal(bed.gateway.submissions.length, 0);

    // The same source and accepted recomposition are checked in a successor.
    // Exclude the named identity that this environment cannot authorize.
    // Each DUT can be configured, and its cleanup stays on it.
    const acceptedIds = ids.slice(0, 4);
    const compile = await bed.startCompile({ cases, booking: booked.run, exclude: [ids[4]!], reuse: initial, predecessor: initial.planRun });
    assert.equal(compile.subject, initial.subject);
    assert.equal(compile.recomposition?.resultRef, initial.recomposition.resultRef);
    const answer = await bed.handIn(compile, {
      [ids[0]!]: { deviceMethod: 'cmd_config' },
      [ids[1]!]: { deviceMethod: 'cmd_enable', cleanup: false },
      [ids[3]!]: { deviceMethod: 'cmd_config', deviceObject: 'widget-peer-seat' },
    });
    assert.deepEqual(checkedCases(answer, compile), acceptedIds, JSON.stringify(answer.errors));
    for (const [i, id] of acceptedIds.entries()) {
      const row = itemResult(answer, compile.items.get(id)!);
      const commands = row.requirements.find(requirement => requirement.requirement === 'commands_known');
      assert.equal(commands?.status, 'satisfied');
      const data = commands!.claims.find(claim => claim.statement.verdict === 'pass' && claim.statement.data?.command_catalog)?.statement.data;
      assert.ok(data);
      if (i === 2) assert.equal(Object.hasOwn(data, 'execution_context'), false);
      else assert.deepEqual(data.execution_context, global);
    }

    // Recreate the real workbook from the accepted plans and validate it in a
    // separate Hub run with the exact same frozen contract, profile and inventory.
    const verification = await bed.verify(compile);
    const pinned = async (run: string) => ((await bed.runRecord(run)).sources as Array<{ slot: string; reference: string }>)
      .filter(source => ['contract', 'profile', 'inventory'].includes(source.slot))
      .map(source => [source.slot, source.reference]).sort();
    const sources = await pinned(compile.planRun);
    assert.equal(sources.length, 3);
    assert.deepEqual(await pinned(verification.run), sources);
    const model = coreModel(verification.workbook);
    const calls = new Map<string, string[]>(), cleanups = new Map<string, string[]>();
    let current: string | undefined;
    for (const row of model.sheets[0]!.rows) {
      const cell = (column: string) => row.cells.find(one => one.reference === column + row.number)?.text ?? '';
      if (acceptedIds.includes(cell('A'))) current = cell('A');
      if (!current) continue;
      const spec = cases.find(one => one.autoid === current)!;
      if (cell('G').includes(spec.step ?? GOOD_STEP)) calls.set(current, [cell('E'), cell('F')]);
      if (cell('G').includes('no widget health interval pool-a')) cleanups.set(current, [cell('E'), cell('F')]);
    }
    assert.deepEqual([...calls], [
      [ids[0], ['widget-seat', 'cmd_config']], [ids[1], ['widget-seat', 'cmd_enable']],
      [ids[2], ['widget-seat', 'configure']], [ids[3], ['widget-peer-seat', 'cmd_config']],
    ]);
    assert.deepEqual([...cleanups], [
      [ids[0], ['widget-seat', 'cmd_config']], [ids[2], ['widget-seat', 'configure']],
      [ids[3], ['widget-peer-seat', 'cmd_config']],
    ]);
    const workbookDigest = sha256Hex(verification.workbook);
    assert.ok(verification.submitted.result, JSON.stringify(verification.submitted.errors));
    const proofs = Object.values(verification.submitted.result.partitions).flat()
      .flatMap(row => row.requirements.filter(requirement => requirement.requirement === 'workbook_verified'))
      .flatMap(requirement => requirement.claims)
      .filter(claim => claim.statement.verdict === 'pass' && claim.statement.data?.sha256 === workbookDigest);
    assert.ok(proofs.length > 0, JSON.stringify(verification.submitted.errors));
    for (const proof of proofs) {
      assert.deepEqual(proof.statement.data!.autoids, acceptedIds);
      assert.equal(Object.hasOwn(proof.statement.data!, 'execution_contexts'), false);
    }
    // The synthetic device execution reports its actual case results. The plan
    // marker has never claimed a named actor or a managed-session observation.
    const job = await bed.settle(verification);
    assert.equal(job.ended, 'done');
    assert.deepEqual(job.items, acceptedIds);
    assert.deepEqual(job.rows?.map(row => [row.item, row.verdict]), acceptedIds.map(id => [id, 'pass']));
    assert.ok(job.rows!.every(row => !Object.hasOwn(row, 'execution_contexts')));
    assert.equal(bed.gateway.submissions.length, 1);
    assert.deepEqual(bed.gateway.submissions[0]!.ids, acceptedIds);
    assert.deepEqual(bed.gateway.submissions[0]!.payload, verification.workbook);
  } finally {
    await closeCompileBed();
  }
});
