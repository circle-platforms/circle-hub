import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parameterConfirms } from './address-position.ts';
import { planShell } from './authoring-brief.ts';
import { planDisclosuresOf } from './delivery.ts';
import { lowerPlanIrRecord } from './plan-ir.ts';
import { authoredCaseTexts } from './subject.ts';
import { MANIFEST_DOC, withSubjectDocs } from './test-support.ts';
import { checkPlanObject } from '../tools/check-plan.ts';
import { fixture, policy, ROOT } from '../testing/inverse-alternatives.ts';
import { groupFromSubject, frozenRun } from '../testing/frozen-run.ts';
import { lockedTreeOf, type FlatCatalog } from '../testing/locked-tree.ts';

const A = '192.0.2.200';
const head = 'show demo peer ';
const caseId = 'syn-case-1';
const sourcePrefix = `src:${'a'.repeat(64)}/kityminder@1/s/c-1-`;
const actionRef = `${sourcePrefix}a1`;
const quoteRef = `${sourcePrefix}e1`;
const quote = 'server ready';

function command(ip: string, url: boolean): string {
  return head + (url ? `"http://${ip}/a.txt"` : ip);
}

function world(action: string, licensed: boolean, url: boolean) {
  const manifest = structuredClone(MANIFEST_DOC);
  const input = withSubjectDocs(fixture([command(A, url)]), { manifest });
  const subject = input.subject;
  const catalogDoc = subject.command_catalog as { entries: Array<{ words: string[]; reference: string; signatures: unknown[] }> };
  const signature = `src:${ROOT}/xml@1/x/commands/peer[1]/arguments`;
  const param = url
    ? { name: 'address', type: 'string', native_type: { name: 'STRING', declaration: `${signature}/arg[1]`, grammar: 'famx-command-tree@1' } }
    : { name: 'address', type: 'ipv4', native_type: { name: 'IPADDR', declaration: `${signature}/arg[1]`, grammar: 'famx-command-tree@1' } };
  // The second form takes the two-address lines of the positional cases: a line the catalog cannot place counts as one that writes configuration and owes a cleanup.
  const pair = `src:${ROOT}/xml@1/x/commands/peer[2]/arguments`;
  const text = (name: string, at: number) => ({ name, type: 'string', native_type: { name: 'STRING', declaration: `${pair}/arg[${at}]`, grammar: 'famx-command-tree@1' } });
  catalogDoc.entries.push({
    words: ['show', 'demo', 'peer'],
    reference: `tree:${ROOT}/commands/show/demo/peer`,
    signatures: [{ id: '1', reference: signature, params: [param] }, { id: '2', reference: pair, params: [text('address', 1), text('other', 2)] }],
  });
  subject.case_texts = authoredCaseTexts({ source_atoms: [{ kind: 'action', content: action }] });
  const licence = licensed ? [{ slot: 'server', kind: 'seat_address', seat: 'server', address_family: 'ipv4', original_literal: A }] : [];
  subject.recomposition = {
    receipt: `rec:${'9'.repeat(64)}`,
    record: {
      schema: 'recompose-record@2',
      test_case_identifier: { id: caseId },
      traceability: { source_atoms: [{ id: 'a1', kind: 'action', text: action, quote_ref: actionRef }, { id: 'a2', kind: 'expected', text: quote, quote_ref: quoteRef }] },
      test_inputs: { actions: [{ atom_id: 'a1', text: action, quote_ref: actionRef, span: [0, action.length], parameter_bindings: licence }] },
      expected_results: { slots: [{ slot_id: 'e1', atom_id: 'a2' }] },
      preconditions: [],
      open_issues: [],
    },
  };
  const built = groupFromSubject(input, { leases: { now: subject.now, entries: subject.leases ?? [] } });
  const item = {
    id: 'syn', label: '合成', location: actionRef,
    fields: {
      autoid: '990000000000000031', title: '合成用例',
      steps: [{ text: action, expected: [quote] }],
      expected_nodes: [{ reference: quoteRef, text: quote }],
      recomposition: subject.recomposition,
    },
  };
  const run = frozenRun({ groups: [built.group], sources: built.sources, items: [item], root: ROOT, command_policy: policy });
  return { input, run, catalog: lockedTreeOf(catalogDoc as unknown as FlatCatalog), objects: input.objects };
}

function plan(lines: string[], bindings: Record<string, unknown>, description = '合成读数') {
  return {
    schema: 'plan-ir@1', item: 'syn', handling: 'handled', text: 'syn', cleanup_mode: 'auto',
    address_bindings: bindings,
    steps: lines.map((line) => ({ object: 'widget-seat', method: 'configure', args: [line], keywords: {}, description, author_step_refs: ['a1'] })),
    expects: [{ after: lines.length, locator: { atom_id: 'a2' } }],
    slot_bindings: [{ slot: 'e1', assertions: ['1'] }],
  };
}

function frozenItem(run: Record<string, unknown>): Record<string, unknown> {
  return (run.items as Record<string, unknown>[])[0]!;
}

function codes(result: { problems: Array<{ code?: string; message?: string }> }): string[] {
  return result.problems.map((problem) => problem.code ?? problem.message ?? '');
}

test('checkPlanObject keeps an unfulfilled declaration and does not treat two destinations as one replacement', () => {
  const role = { role: 'backend_server', family: 'ipv4', author_case_literal: A };
  const dut = { role: 'dut_interface', family: 'ipv4', device: 'dut0', author_case_literal: A };
  const typed = world(command(A, false), true, false);
  const omitted = checkPlanObject('omitted.json', plan([command(A, false)], { server: role }), typed.run, typed.catalog, null, [], typed.objects);
  assert.equal(omitted.ok, false, JSON.stringify(omitted.problems));
  assert.ok(codes(omitted).includes('case-compile.replacement_missing'), JSON.stringify(omitted.problems));
  assert.ok(!codes(omitted).some((code) => code.includes('mapping_bijection') || code === 'check_error'));
  const omittedLowered = lowerPlanIrRecord(plan([command(A, false)], { server: role }, `peer \${addr:server}`), { run: typed.run, item: frozenItem(typed.run), catalog: typed.catalog, objects: typed.objects });
  assert.equal(omittedLowered.ok, true);
  if (omittedLowered.ok) {
    const data = omittedLowered.value.slots!.plan[0].data as { steps: Array<{ args: string[]; description?: string }>; replacements: unknown; recomposition: { rebindings: unknown }; expects: Array<{ text: string }> };
    assert.equal(data.steps[0]!.args[0], command(A, false));
    assert.equal(data.steps[0]!.description, 'peer 192.0.2.90');
    assert.equal(data.expects[0]!.text, quote);
    assert.deepEqual(data.replacements, []);
    assert.deepEqual(data.recomposition.rebindings, [{ slot: A, from: A, to: '192.0.2.90', source_of_value: 'backend_server' }]);
    assert.deepEqual(planDisclosuresOf({ items: [omittedLowered.value] }, 'syn').replacements, []);
  }

  const url = world(command(A, true), true, true);
  const urlPlan = plan([command(A, true)], { server: role }, `peer \${addr:server}`);
  const urlOmitted = checkPlanObject('url-omitted.json', urlPlan, url.run, url.catalog, null, [], url.objects);
  assert.equal(urlOmitted.ok, true, JSON.stringify(urlOmitted.problems));
  const urlLowered = lowerPlanIrRecord(urlPlan, { run: url.run, item: frozenItem(url.run), catalog: url.catalog, objects: url.objects });
  assert.equal(urlLowered.ok, true);
  if (urlLowered.ok) {
    const data = urlLowered.value.slots!.plan[0].data as { replacements: Array<{ case: string; bed: string }>; recomposition: { rebindings: unknown } };
    assert.deepEqual(data.replacements, []);
    assert.deepEqual(data.recomposition.rebindings, [{ slot: A, from: A, to: '192.0.2.90', source_of_value: 'backend_server' }]);
    assert.deepEqual(planDisclosuresOf({ items: [urlLowered.value] }, 'syn').replacements, []);
  }
  const keptPlan = plan([command(A, true)], {});
  const kept = checkPlanObject('kept.json', keptPlan, url.run, url.catalog, null, [], url.objects);
  assert.equal(kept.ok, true, JSON.stringify(kept.problems));
  const keptLowered = lowerPlanIrRecord(keptPlan, { run: url.run, item: frozenItem(url.run), catalog: url.catalog, objects: url.objects });
  assert.equal(keptLowered.ok, true);
  if (keptLowered.ok) {
    const data = keptLowered.value.slots!.plan[0].data as { replacements: unknown; recomposition: { rebindings: unknown } };
    assert.deepEqual(data.replacements, []);
    assert.deepEqual(data.recomposition.rebindings, []);
  }

  const boundPlan = plan([command('${addr:server}', true)], { server: role });
  const bound = checkPlanObject('bound.json', boundPlan, url.run, url.catalog, null, [], url.objects);
  assert.equal(bound.ok, true, JSON.stringify(bound.problems));
  const boundLowered = lowerPlanIrRecord(boundPlan, { run: url.run, item: frozenItem(url.run), catalog: url.catalog, objects: url.objects });
  assert.equal(boundLowered.ok, true);
  if (boundLowered.ok) assert.deepEqual(planDisclosuresOf({ items: [boundLowered.value] }, 'syn').replacements, [{ case: A, bed: '192.0.2.90' }]);

  const evidence = (second: string, urlArg: boolean) => {
    const lines = [command('${addr:server}', urlArg), command(`\${addr:${second}}`, urlArg)];
    const bindings = { server: role, [second]: dut };
    const host = urlArg ? url : typed;
    const checked = checkPlanObject(`${second}.json`, plan(lines, bindings), host.run, host.catalog, null, [], host.objects);
    assert.equal(checked.ok, true, JSON.stringify(checked.problems));
    assert.ok(!codes(checked).some((code) => code.includes('mapping_bijection') || code === 'check_error'));
    const lowered = lowerPlanIrRecord(plan(lines, bindings), { run: host.run, item: frozenItem(host.run), catalog: host.catalog, objects: host.objects });
    assert.equal(lowered.ok, true);
    if (!lowered.ok) return { steps: [], replacements: [], rebindings: [] };
    const data = lowered.value.slots!.plan[0].data as { steps: Array<{ args: string[] }>; replacements: unknown; recomposition: { rebindings: unknown }; expects: Array<{ text: string }> };
    assert.equal(data.expects[0]!.text, quote);
    return { steps: data.steps.map((step) => step.args[0]), replacements: data.replacements, rebindings: data.recomposition.rebindings };
  };
  for (const urlArg of [false, true]) {
    const first = evidence('aa', urlArg);
    const retry = evidence('aa', urlArg);
    const renamed = evidence('zz', urlArg);
    assert.deepEqual(retry, first);
    assert.deepEqual(renamed, first);
    assert.deepEqual(first.replacements, []);
    assert.equal((first.steps as string[])[0]!.includes('192.0.2.90'), true);
    assert.equal((first.steps as string[])[1]!.includes('192.0.2.10'), true);
  }

  assert.equal(boundLowered.ok, true);
  if (boundLowered.ok) {
    const unearned = structuredClone(boundLowered.value) as unknown as { slots: { plan: Array<{ data: { replacements: Array<{ case: string; bed: string }> } }> } };
    unearned.slots.plan[0]!.data.replacements.push({ case: A, bed: '192.0.2.10' });
    const claimed = checkPlanObject('unearned.json', unearned, url.run, url.catalog, null, [], url.objects);
    assert.equal(claimed.ok, false);
    assert.ok(codes(claimed).includes('case-compile.replacement_invalid'), JSON.stringify(claimed.problems));
  }
});

test('every actual use of an unlicensed source is refused, and a licence covers one target or two', () => {
  const action = command(A, true);
  const server = { role: 'backend_server', family: 'ipv4', author_case_literal: A };
  const dut = { role: 'dut_interface', family: 'ipv4', device: 'dut0', author_case_literal: A };
  const single = [command('${addr:server}', true)];
  const multi = [command('${addr:server}', true), command('${addr:dut}', true)];
  const run = (licensed: boolean, lines: string[], bindings: Record<string, unknown>) => {
    const host = world(action, licensed, true);
    const ir = plan(lines, bindings);
    const checked = checkPlanObject('uses.json', ir, host.run, host.catalog, null, [], host.objects);
    const lowered = lowerPlanIrRecord(ir, { run: host.run, item: frozenItem(host.run), catalog: host.catalog, objects: host.objects });
    return { host, checked, lowered };
  };
  const oneOff = run(false, single, { server });
  assert.equal(oneOff.checked.ok, false);
  assert.ok(codes(oneOff.checked).includes('case-compile.replacement_invalid'), JSON.stringify(oneOff.checked.problems));
  const twoOff = run(false, multi, { server, dut });
  assert.equal(twoOff.checked.ok, false, JSON.stringify(twoOff.checked.problems));
  assert.ok(codes(twoOff.checked).includes('case-compile.replacement_invalid'), JSON.stringify(twoOff.checked.problems));
  const oneOn = run(true, single, { server });
  assert.equal(oneOn.checked.ok, true, JSON.stringify(oneOn.checked.problems));
  assert.equal(oneOn.lowered.ok, true);
  if (oneOn.lowered.ok) assert.deepEqual(planDisclosuresOf({ items: [oneOn.lowered.value] }, 'syn').replacements, [{ case: A, bed: '192.0.2.90' }]);
  const twoOn = run(true, multi, { server, dut });
  assert.equal(twoOn.checked.ok, true, JSON.stringify(twoOn.checked.problems));
  assert.equal(twoOn.lowered.ok, true);
  if (twoOn.lowered.ok) {
    const data = twoOn.lowered.value.slots!.plan[0].data as { replacements: unknown; recomposition: { rebindings: Array<{ slot: string; from: string; to: string }> } };
    assert.deepEqual(data.replacements, []);
    assert.deepEqual(planDisclosuresOf({ items: [twoOn.lowered.value] }, 'syn').replacements, [{ case: A, bed: '192.0.2.90' }, { case: A, bed: '192.0.2.10' }]);
    const claimed = structuredClone(twoOn.lowered.value) as unknown as { slots: { plan: Array<{ data: { recomposition: { rebindings: Array<{ slot: string; from: string; to: string }> } } }> } };
    claimed.slots.plan[0]!.data.recomposition.rebindings.push({ slot: 'raw-claim', from: A, to: '192.0.2.10' });
    assert.deepEqual(planDisclosuresOf({ items: [claimed] }, 'syn').replacements, [{ case: A, bed: '192.0.2.90' }, { case: A, bed: '192.0.2.10' }]);
    const raw = checkPlanObject('raw.json', claimed, twoOn.host.run, twoOn.host.catalog, null, [], twoOn.host.objects);
    assert.equal(raw.ok, true, JSON.stringify(raw.problems));
  }
  const plain = run(false, [action], {});
  assert.equal(plain.checked.ok, true, JSON.stringify(plain.checked.problems));
  assert.equal(plain.lowered.ok, true);
  if (plain.lowered.ok) {
    const data = plain.lowered.value.slots!.plan[0].data as { replacements: unknown; recomposition: { rebindings: unknown } };
    assert.deepEqual(data.replacements, []);
    assert.deepEqual(data.recomposition.rebindings, []);
  }
});

test('the shell that a brief prints becomes a plan the check takes when the steps and the step of each expected result are added', () => {
  const host = world(command(A, true), true, true), shell = planShell(frozenItem(host.run))!;
  const expects = (shell.expects as Array<Record<string, unknown>>).map((row) => ({ ...row, after: 1 }));
  const steps = [{ object: 'widget-seat', method: 'configure', args: [command('${addr:server}', true)], keywords: {}, author_step_refs: ['a1'] }];
  const filled = { ...shell, text: 'syn', address_bindings: { server: { role: 'backend_server', family: 'ipv4', author_case_literal: A } }, steps, expects };
  const checked = checkPlanObject('shell.json', filled, host.run, host.catalog, null, [], host.objects);
  assert.deepEqual([checked.ok, checked.problems, expects.length], [true, [], 1]);
});

test('an address that the author wrote nowhere stands for none of the case: the binding keeps its own address, and nothing is recorded as replaced', () => {
  const host = world(command(A, true), true, true), foreign = '198.51.100.10';
  const lowered = (literal: string) => {
    const ir = plan([command('${addr:server}', true)], { server: { role: 'backend_server', family: 'ipv4', author_case_literal: literal } });
    const checked = checkPlanObject('foreign.json', ir, host.run, host.catalog, null, [], host.objects);
    assert.equal(checked.ok, true, JSON.stringify(checked.problems));
    const out = lowerPlanIrRecord(ir, { run: host.run, item: frozenItem(host.run), catalog: host.catalog, objects: host.objects });
    assert.ok(out.ok);
    return out.value.slots!.plan[0].data as { steps: Array<{ args: string[] }>; replacements: unknown[]; recomposition: { rebindings: unknown[] } };
  };
  const kept = lowered(A), dropped = lowered(foreign);
  assert.deepEqual([kept.replacements.length, kept.recomposition.rebindings.length], [1, 1], 'the address the author wrote is recorded as before');
  assert.deepEqual([dropped.replacements, dropped.recomposition.rebindings], [[], []]);
  assert.equal(dropped.steps[0]!.args[0], kept.steps[0]!.args[0]);
});

test('a URL host change is reported only where that position shows it', () => {
  const action = command(A, true);
  const server = { role: 'backend_server', family: 'ipv4', author_case_literal: A };
  const dut = { role: 'dut_interface', family: 'ipv4', device: 'dut0', author_case_literal: A };
  const host = world(action, true, true);
  const lowered = lowerPlanIrRecord(plan([command('${addr:server}', true)], { server }), { run: host.run, item: frozenItem(host.run), catalog: host.catalog, objects: host.objects });
  assert.equal(lowered.ok, true);
  if (!lowered.ok) return;
  const raw = structuredClone(lowered.value) as unknown as { item: string; handling: string; slots: { plan: Array<{ data: { steps: Array<{ args: string[] }>; replacements: Array<{ case: string; bed: string }>; expects: Array<{ text: string }>; recomposition: { rebindings: unknown[] } } }> } };
  raw.slots.plan[0]!.data.steps[0]!.args[0] = action;
  raw.slots.plan[0]!.data.replacements = [{ case: A, bed: '192.0.2.90' }];
  raw.slots.plan[0]!.data.recomposition.rebindings = [];
  const kept = checkPlanObject('raw-host.json', raw, host.run, host.catalog, null, [], host.objects);
  assert.equal(kept.ok, true, JSON.stringify(kept.problems));
  assert.equal(raw.slots.plan[0]!.data.expects[0]!.text, quote);
  const rawDisclosure = planDisclosuresOf({ items: [raw] }, 'syn');
  assert.deepEqual(rawDisclosure.replacements, []);
  assert.deepEqual(rawDisclosure.claims, [{ case: A, bed: '192.0.2.90' }]);
  const queryLine = `show demo peer "http://${A}/a.txt?value=\${addr:server}"`;
  const queryIr = plan([queryLine], { server });
  const queryChecked = checkPlanObject('query.json', queryIr, host.run, host.catalog, null, [], host.objects);
  assert.equal(queryChecked.ok, true, JSON.stringify(queryChecked.problems));
  const queryLowered = lowerPlanIrRecord(queryIr, { run: host.run, item: frozenItem(host.run), catalog: host.catalog, objects: host.objects });
  assert.equal(queryLowered.ok, true);
  if (!queryLowered.ok) return;
  const queryData = queryLowered.value.slots!.plan[0].data as { steps: Array<{ args: string[] }>; replacements: unknown; expects: Array<{ text: string }> };
  assert.equal(queryData.steps[0]!.args[0], `show demo peer "http://${A}/a.txt?value=192.0.2.90"`);
  assert.equal(queryData.expects[0]!.text, quote);
  assert.deepEqual(queryData.replacements, []);
  assert.deepEqual(planDisclosuresOf({ items: [queryLowered.value] }, 'syn').replacements, []);
  const mixedIr = plan([command('${addr:server}', true), action], { server, dut });
  const mixedChecked = checkPlanObject('mixed.json', mixedIr, host.run, host.catalog, null, [], host.objects);
  assert.equal(mixedChecked.ok, true, JSON.stringify(mixedChecked.problems));
  const mixedLowered = lowerPlanIrRecord(mixedIr, { run: host.run, item: frozenItem(host.run), catalog: host.catalog, objects: host.objects });
  assert.equal(mixedLowered.ok, true);
  if (!mixedLowered.ok) return;
  const mixedData = mixedLowered.value.slots!.plan[0].data as { steps: Array<{ args: string[] }>; replacements: unknown; recomposition: { rebindings: Array<{ from: string; to: string }> }; expects: Array<{ text: string }> };
  assert.equal(mixedData.steps[0]!.args[0], command('192.0.2.90', true));
  assert.equal(mixedData.steps[1]!.args[0], action);
  assert.equal(mixedData.expects[0]!.text, quote);
  const mixedDisclosure = planDisclosuresOf({ items: [mixedLowered.value] }, 'syn');
  assert.deepEqual(mixedDisclosure.replacements, []);
  assert.equal(mixedData.recomposition.rebindings.filter((row) => row.to === '192.0.2.90').length, 1);
  assert.equal(mixedData.recomposition.rebindings.filter((row) => row.to === '192.0.2.10').length, 1);
  assert.equal(mixedData.steps[1]!.args[0].includes('192.0.2.90'), false);
  const prose = structuredClone(raw) as typeof raw;
  prose.slots.plan[0]!.data.steps[0]!.args[0] = 'show demo peer "sample only http://192.0.2.90/file"';
  prose.slots.plan[0]!.data.replacements = [{ case: A, bed: '192.0.2.90' }];
  prose.slots.plan[0]!.data.recomposition.rebindings = [];
  const proseChecked = checkPlanObject('prose.json', prose, host.run, host.catalog, null, [], host.objects);
  assert.equal(proseChecked.ok, true, JSON.stringify(proseChecked.problems));
  const proseDisclosure = planDisclosuresOf({ items: [prose] }, 'syn');
  assert.deepEqual(proseDisclosure.replacements, []);
  assert.deepEqual(proseDisclosure.claims, [{ case: A, bed: '192.0.2.90' }]);
});

test('a positional rebinding is confirmed only at the parameter occurrence it names', () => {
  const action = command(A, true);
  const server = { role: 'backend_server', family: 'ipv4', author_case_literal: A };
  const dut = { role: 'dut_interface', family: 'ipv4', device: 'dut0', author_case_literal: A };
  const host = world(action, true, true);
  const lowered = lowerPlanIrRecord(plan([command('${addr:server}', true), command('${addr:dut}', true)], { server, dut }), { run: host.run, item: frozenItem(host.run), catalog: host.catalog, objects: host.objects });
  assert.equal(lowered.ok, true, JSON.stringify(lowered));
  if (!lowered.ok) return;
  type Row = { slot: string; from: string; to: string; source_of_value?: string };
  type Item = { slots: { plan: Array<{ data: { steps: Array<{ args: string[] }>; recomposition: { rebindings: Row[] } } }> } };
  const positive = structuredClone(lowered.value) as unknown as Item;
  const data = positive.slots.plan[0]!.data;
  assert.equal(data.steps[0]!.args[0], command('192.0.2.90', true));
  assert.equal(data.steps[1]!.args[0], command('192.0.2.10', true));
  assert.equal(data.recomposition.rebindings.find((row) => row.to === '192.0.2.90')?.slot, '/steps/0/args/0#0');
  const applied = (item: Item) => planDisclosuresOf({ items: [item] }, 'syn').replacements;
  const hasBed = (rows: Array<{ bed: string }>, bed: string) => rows.some((row) => row.bed === bed);
  assert.deepEqual(applied(positive), [{ case: A, bed: '192.0.2.90' }, { case: A, bed: '192.0.2.10' }]);
  assert.equal(checkPlanObject('located.json', positive, host.run, host.catalog, null, [], host.objects).ok, true);
  const legacy = structuredClone(positive);
  legacy.slots.plan[0]!.data.recomposition.rebindings.push({ slot: A, from: A, to: '192.0.2.90', source_of_value: 'backend_server' });
  assert.equal(checkPlanObject('legacy-slot.json', legacy, host.run, host.catalog, null, [], host.objects).ok, true);

  const swapped = structuredClone(positive);
  const steps = swapped.slots.plan[0]!.data.steps;
  [steps[0]!.args[0], steps[1]!.args[0]] = [steps[1]!.args[0]!, steps[0]!.args[0]!];
  assert.deepEqual(applied(swapped), []);

  const moved = structuredClone(positive);
  const pointed = moved.slots.plan[0]!.data.recomposition.rebindings.find((row) => row.slot === '/steps/0/args/0#0');
  assert.ok(pointed);
  pointed.slot = '/steps/1/args/0#0';
  assert.equal(hasBed(applied(moved), '192.0.2.90'), false);
  assert.equal(hasBed(applied(moved), '192.0.2.10'), true);

  const both = 'show demo peer "http://${addr:server}/a.txt" "http://${addr:dut}/b.txt"';
  const repeatedLowered = lowerPlanIrRecord(plan([both], { server, dut }), { run: host.run, item: frozenItem(host.run), catalog: host.catalog, objects: host.objects });
  assert.equal(repeatedLowered.ok, true, JSON.stringify(repeatedLowered));
  if (!repeatedLowered.ok) return;
  const repeated = structuredClone(repeatedLowered.value) as unknown as Item;
  assert.deepEqual(repeated.slots.plan[0]!.data.recomposition.rebindings.map((row) => row.slot), ['/steps/0/args/0#0', '/steps/0/args/0#1']);
  const repeatedData = repeated.slots.plan[0]!.data;
  assert.equal(parameterConfirms(repeatedData, '/steps/0/args/0#0', '192.0.2.90'), true);
  assert.equal(parameterConfirms(repeatedData, '/steps/0/args/0#1', '192.0.2.10'), true);
  assert.deepEqual(applied(repeated), [{ case: A, bed: '192.0.2.90' }, { case: A, bed: '192.0.2.10' }]);
  const coordinate = (line: string, index: number) => {
    const lowered = lowerPlanIrRecord(plan([`show demo peer ${line}`], { server }), { run: host.run, item: frozenItem(host.run), catalog: host.catalog, objects: host.objects });
    assert.equal(lowered.ok, true, JSON.stringify(lowered));
    if (!lowered.ok) return;
    const item = structuredClone(lowered.value) as unknown as Item;
    const body = item.slots.plan[0]!.data;
    const slot = `/steps/0/args/0#${index}`;
    assert.equal(body.recomposition.rebindings.find((row) => row.to === '192.0.2.90')?.slot, slot, line);
    assert.equal(parameterConfirms(body, slot, '192.0.2.90'), true, line);
    assert.equal(hasBed(applied(item), '192.0.2.90'), true, line);
    const checked = checkPlanObject('coordinate.json', item, host.run, host.catalog, null, [], host.objects);
    assert.equal(codes(checked).includes('case-compile.replacement_invalid'), false, JSON.stringify(checked.problems));
    const moved = structuredClone(item);
    const named = moved.slots.plan[0]!.data.recomposition.rebindings.find((row) => row.to === '192.0.2.90');
    assert.ok(named);
    named.slot = `/steps/0/args/0#${index === 0 ? 1 : index - 1}`;
    assert.equal(parameterConfirms(moved.slots.plan[0]!.data, named.slot, '192.0.2.90'), false, line);
    assert.equal(hasBed(applied(moved), '192.0.2.90'), false, line);
    if (index > 0) {
      const swapped = structuredClone(item);
      const arg = swapped.slots.plan[0]!.data.steps[0]!.args[0] ?? '';
      swapped.slots.plan[0]!.data.steps[0]!.args[0] = arg.replace('192.0.2.205', '\0').replace('192.0.2.90', '192.0.2.205').replace('\0', '192.0.2.90');
      assert.equal(parameterConfirms(swapped.slots.plan[0]!.data, slot, '192.0.2.90'), false, line);
      assert.equal(hasBed(applied(swapped), '192.0.2.90'), false, line);
    }
  };
  coordinate('192.0.2.205 ${addr:server}', 1);
  coordinate('http://192.0.2.205/ ${addr:server}', 1);
  coordinate('http://x/?a=${addr:server} ${addr:server}', 0);
  repeatedData.steps[0]!.args[0] = 'show demo peer "http://192.0.2.10/a.txt" "http://192.0.2.90/b.txt"';
  assert.equal(parameterConfirms(repeatedData, '/steps/0/args/0#0', '192.0.2.90'), false);
  assert.equal(parameterConfirms(repeatedData, '/steps/0/args/0#0', '192.0.2.10'), true);
  assert.equal(parameterConfirms(repeatedData, '/steps/0/args/0#1', '192.0.2.10'), false);
  assert.deepEqual(applied(repeated), []);
});
test('two author addresses that end at one bed address stay positional rebindings and are not offered as one-to-one replacements', () => {
  const B = '192.0.2.201';
  const first = { role: 'backend_server', family: 'ipv4', author_case_literal: A }, second = { role: 'backend_server', family: 'ipv4', author_case_literal: B };
  const host = world(`${command(A, true)}\n${command(B, true)}`, true, true);
  const lowered = lowerPlanIrRecord(plan([command('${addr:one}', true), command('${addr:two}', true)], { one: first, two: second }), { run: host.run, item: frozenItem(host.run), catalog: host.catalog, objects: host.objects });
  assert.equal(lowered.ok, true, JSON.stringify(lowered));
  if (!lowered.ok) return;
  const data = lowered.value.slots!.plan[0].data as { steps: Array<{ args: string[] }>; replacements: unknown; recomposition: { rebindings: Array<{ slot: string; from: string; to: string }> } };
  assert.deepEqual(data.steps.map((step) => step.args[0]), [command('192.0.2.90', true), command('192.0.2.90', true)], 'both bindings end at the one bed address');
  assert.deepEqual(data.recomposition.rebindings.map((row) => [row.slot, row.from, row.to]), [['/steps/0/args/0#0', A, '192.0.2.90'], ['/steps/1/args/0#0', B, '192.0.2.90']], 'each use stays a positional rebinding');
  assert.deepEqual(data.replacements, [], 'two sources and one target is not a one-to-one pair');
  assert.deepEqual(planDisclosuresOf({ items: [lowered.value] }, 'syn').replacements, [{ case: A, bed: '192.0.2.90' }, { case: B, bed: '192.0.2.90' }], 'the report still names each change that the commands show at its position');
});

test('a quoted CIDR at the command confirms that address, keeps the prefix, and is not refused', () => {
  const server = { role: 'backend_server', family: 'ipv4', author_case_literal: A };
  const host = world(command(A, true), true, true);
  const ir = plan([`show demo peer "\${addr:server}/32"`], { server });
  const checked = checkPlanObject('cidr.json', ir, host.run, host.catalog, null, [], host.objects);
  assert.equal(checked.ok, true, JSON.stringify(checked.problems));
  const lowered = lowerPlanIrRecord(ir, { run: host.run, item: frozenItem(host.run), catalog: host.catalog, objects: host.objects });
  assert.equal(lowered.ok, true, JSON.stringify(lowered));
  if (!lowered.ok) return;
  const data = lowered.value.slots!.plan[0].data as { steps: Array<{ args: string[] }>; replacements: unknown; expects: Array<{ text: string }>; recomposition: { rebindings: unknown } };
  assert.equal(data.steps[0]!.args[0], 'show demo peer "192.0.2.90/32"');
  assert.equal(data.expects[0]!.text, quote);
  assert.deepEqual(data.replacements, [{ case: A, bed: '192.0.2.90' }]);
  const raw = structuredClone(lowered.value) as unknown as { slots: { plan: Array<{ data: { steps: Array<{ args: string[] }>; replacements: unknown; expects: Array<{ text: string }>; recomposition: { rebindings: unknown } } }> } };
  raw.slots.plan[0]!.data.steps[0]!.args[0] = 'show demo peer "192.0.2.90/32"';
  raw.slots.plan[0]!.data.replacements = [{ case: A, bed: '192.0.2.90' }];
  raw.slots.plan[0]!.data.recomposition.rebindings = [];
  raw.slots.plan[0]!.data.expects[0]!.text = quote;
  const rawChecked = checkPlanObject('cidr-raw.json', raw, host.run, host.catalog, null, [], host.objects);
  assert.equal(rawChecked.ok, true, JSON.stringify(rawChecked.problems));
  assert.equal(raw.slots.plan[0]!.data.steps[0]!.args[0], 'show demo peer "192.0.2.90/32"');
  assert.equal(raw.slots.plan[0]!.data.expects[0]!.text, quote);
  assert.deepEqual(planDisclosuresOf({ items: [raw] }, 'syn').replacements, [{ case: A, bed: '192.0.2.90' }]);
});
