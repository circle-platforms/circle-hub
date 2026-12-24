import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkCommandsKnown, checkContractShape } from './checks.ts';
import { parseRuntimeContract, refusedAccess } from './runtime-contract.ts';
import { planSubject } from './subject.ts';
import { coreModel, judgedAtStart, workbookCheckInput } from '../testing/workbook-model.ts';
import { generationFixture } from '../testing/workbook.ts';
import { executionVolumes, generateWorkbook, generateWorkbookSet, type GenerationInput } from './generate.ts';
import { verifiedContext } from './managed-sessions.ts';
import { parseProfile } from './profile.ts';
import { isManaged, planUnsuccessfulVolume } from './scope-delivery.ts';
import checkWorkbook, { readWorkbook } from './workbook.ts';
import { bedsOf, contractOf, subjectOf, goodData, AUTOID, COMMAND_CATALOG, CONTRACT_DOC, MANIFEST_DOC, QUOTE } from './test-support.ts';
import { caseGroup } from '../testing/frozen-run.ts';
import { entry, profileDocument } from '../testing/runtime.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';

const SHA = 'b'.repeat(64);
const REFUSED = { source: 'synthetic-framework/lib/seat.py', sha256: SHA, rows: [{ object: 'widget-seat', method: 'configure', access: ['DEMO_LEVEL_CONFIG'] }] };
const contractWith = (refused?: unknown) => signTypedRuntime({ ...structuredClone(CONTRACT_DOC), ...(refused === undefined ? {} : { refused_access: refused }) } as Record<string, unknown>);
function catalogWith(level?: string) {
  const entries = structuredClone(COMMAND_CATALOG.entries) as Array<{ signatures: Array<Record<string, unknown>> }>;
  for (const entry of entries) for (const signature of entry.signatures) if (level) signature.access = { name: level, declaration: String(signature.reference).replace(/\/arguments$/, ''), grammar: 'famx-command-tree@2' };
  return entries;
}
function outcomes(contract: unknown, level?: string) {
  const data = goodData(); delete data.command_identities;
  const fields = { autoid: AUTOID, title: '合成用例', path: ['合成文档', '合成用例'], priority: '2', steps: [{ text: '合成步骤' }], expected: [QUOTE.text] };
  const cg = caseGroup({ contract });
  const raw = { item: { id: 'doc-1:c-1', location: QUOTE.reference, fields }, slots: { plan: [{ data }] }, catalog: catalogWith(level), catalog_complete: true, context: { command_policy: COMMAND_CATALOG.policy, root: COMMAND_CATALOG.root, groups: [cg.group] }, objects: cg.objects };
  const subject = planSubject(raw);
  return [...checkCommandsKnown({ subject, objects: cg.objects }), ...checkContractShape({ subject, objects: cg.objects })];
}
const refusals = (rows: Array<{ verdict: string; statement: string }>) => rows.filter((row) => row.verdict === 'fail' && row.statement.includes('refused_access'));

test('the contract declares, row by row, the access levels a method’s prompt refuses; the original identity is untouched', () => {
  const plain = parseRuntimeContract(contractWith()), declared = parseRuntimeContract(contractWith(REFUSED));
  assert.ok(plain.ok && declared.ok, JSON.stringify(declared));
  if (!plain.ok || !declared.ok) return;
  assert.deepEqual(refusedAccess(declared.contract, 'widget-seat', 'configure'), ['DEMO_LEVEL_CONFIG']);
  assert.deepEqual(refusedAccess(declared.contract, 'widget-host', 'shell'), []);
  assert.deepEqual(refusedAccess(plain.contract, 'widget-seat', 'configure'), []);
  assert.equal(declared.contract.pinned.identity, plain.contract.pinned.identity, 'an addition on top of the original contract');
  assert.notEqual(declared.contract.digest, plain.contract.digest);
  for (const bad of [
    { ...REFUSED, rows: [] }, { ...REFUSED, sha256: 'short' }, { source: REFUSED.source, sha256: SHA },
    { ...REFUSED, rows: [{ object: 'widget-seat', method: 'configure', access: [] }] },
    { ...REFUSED, rows: [{ object: 'widget-seat', method: 'configure', access: ['two words'] }] },
    { ...REFUSED, rows: [REFUSED.rows[0], REFUSED.rows[0]] },
    { ...REFUSED, rows: [{ ...REFUSED.rows[0], note: '多出来的字段' }] },
    { ...REFUSED, rows: [{ object: 'widget-seat', method: 'no-such-method', access: ['DEMO_LEVEL_CONFIG'] }] },
  ]) {
    const parsed = parseRuntimeContract(contractWith(bad));
    assert.equal(parsed.ok, false, JSON.stringify(bad));
    if (!parsed.ok) assert.ok(parsed.problems.some((problem) => problem.pointer.startsWith('/refused_access')), JSON.stringify(parsed.problems));
  }
});

test('a command of a refused level under that method is refused before dispatch, with the level, the method and what can send it', () => {
  const found = refusals(outcomes(contractWith(REFUSED), 'DEMO_LEVEL_CONFIG'));
  assert.equal(found.length >= 1, true, 'the plan’s device command is sent with the method whose prompt refuses its level');
  assert.match(found[0].statement, /命令“widget health interval”在锁定命令树里的级别是 DEMO_LEVEL_CONFIG，方法 configure 下发时所在的提示符不接受这一级别的命令（执行器规则 refused_access），设备会以语法错误拒绝/);
  assert.match(found[0].statement, /这台设备上没有声明可以下发它的方法，缺的是执行器规则的方法声明，由执行器规则的维护者补/, 'the fixture has one device method only');
});

test('nothing is refused without all three facts: the level on the signature, the method’s declaration, and that level in it', () => {
  assert.deepEqual(refusals(outcomes(contractWith(REFUSED))), [], 'the tree declares no level for the command');
  assert.deepEqual(refusals(outcomes(contractWith(), 'DEMO_LEVEL_CONFIG')), [], 'the contract declares no refusal');
  assert.deepEqual(refusals(outcomes(contractWith(REFUSED), 'DEMO_LEVEL_USER')), [], 'another level: accepted at that prompt as far as anyone has declared');
  assert.deepEqual(refusals(outcomes(contractWith({ ...REFUSED, rows: [{ object: 'widget-seat', method: 'credential', access: ['DEMO_LEVEL_CONFIG'] }] }), 'DEMO_LEVEL_CONFIG')), [], 'declared for another method of the object');
  assert.equal(checkCommandsKnownVerdict(outcomes(contractWith(REFUSED), 'DEMO_LEVEL_USER')), 'pass');
});
function checkCommandsKnownVerdict(rows: Array<{ verdict: string }>): string { return rows[0].verdict; }

function levelFixture(openEng: boolean) {
  const doc = structuredClone(CONTRACT_DOC) as any;
  const baseEntry = doc.entries.find((row: { e: string; f: string }) => row.e === 'widget-seat' && row.f === 'configure');
  for (const method of ['cmd_enable', 'cmd_config', 'cmd_eng', 'cmd_seg_enable', 'cmd_seg_config']) {
    doc.entries.push({
      ...entry('widget-seat', method, [{ name: 'line', kind: 'positional_only', required: true, default: null }]),
      dispatch: 'cmd_primitive',
      typed_authority: {
        source: baseEntry.typed_authority.source,
        parameters: { line: structuredClone(baseEntry.typed_authority.parameters.line) },
        effects: structuredClone(baseEntry.typed_authority.effects),
      },
    });
  }
  const contract = signTypedRuntime(doc) as any;
  const profile = profileDocument(contract) as any;
  profile.allowed.push(
    { object: 'widget-seat', method: 'cmd_enable', parameters: { line: 'device_cli' } },
    { object: 'widget-seat', method: 'cmd_config', parameters: { line: 'device_cli' } },
    { object: 'widget-seat', method: 'cmd_seg_enable', parameters: { line: 'device_cli' } },
    { object: 'widget-seat', method: 'cmd_seg_config', parameters: { line: 'device_cli' } },
  );
  if (openEng) profile.allowed.push({ object: 'widget-seat', method: 'cmd_eng', parameters: { line: 'device_cli' } });
  return { contract, profile };
}

function outcomesForMethod(contract: unknown, profile: unknown, method: string, level: string) {
  const data = goodData(); delete data.command_identities;
  data.steps[0] = { object: 'widget-seat', method, args: ['widget health interval 60'], keywords: {} };
  const fields = { autoid: AUTOID, title: '合成用例', path: ['合成文档', '合成用例'], priority: '2', steps: [{ text: '合成步骤' }], expected: [QUOTE.text] };
  const cg = caseGroup({ contract, profile, manifest: MANIFEST_DOC });
  const raw = {
    item: { id: 'doc-1:c-1', location: QUOTE.reference, fields },
    slots: { plan: [{ data }] },
    catalog: catalogWith(level),
    catalog_complete: true,
    context: { command_policy: COMMAND_CATALOG.policy, root: COMMAND_CATALOG.root, groups: [cg.group] },
    objects: cg.objects,
  };
  const subject = planSubject(raw);
  return checkCommandsKnown({ subject, objects: cg.objects });
}

test('CLI_LEVEL_ENGINEER on non-cmd_eng and CLI_LEVEL_CONFIG on cmd_enable or cmd_seg_enable are deterministically refused even without refused_access', () => {
  const opened = levelFixture(true);
  const engOnConfig = outcomesForMethod(opened.contract, opened.profile, 'cmd_config', 'CLI_LEVEL_ENGINEER');
  assert.ok(engOnConfig.some((row) => row.verdict === 'fail' && row.statement.includes('CLI_LEVEL_ENGINEER') && row.statement.includes('cmd_eng')), JSON.stringify(engOnConfig));
  const engOnEnable = outcomesForMethod(opened.contract, opened.profile, 'cmd_enable', 'CLI_LEVEL_ENGINEER');
  assert.ok(engOnEnable.some((row) => row.verdict === 'fail' && row.statement.includes('CLI_LEVEL_ENGINEER') && row.statement.includes('cmd_eng')), JSON.stringify(engOnEnable));
  const engOnEng = outcomesForMethod(opened.contract, opened.profile, 'cmd_eng', 'CLI_LEVEL_ENGINEER');
  assert.ok(engOnEng.every((row) => row.verdict === 'pass'), JSON.stringify(engOnEng));

  const closed = levelFixture(false);
  const engNotOpen = outcomesForMethod(closed.contract, closed.profile, 'cmd_config', 'CLI_LEVEL_ENGINEER');
  assert.ok(engNotOpen.some((row) => row.verdict === 'fail' && row.statement.includes('profile.allowed 当前未开放 widget-seat.cmd_eng')), JSON.stringify(engNotOpen));

  const cfgOnEnable = outcomesForMethod(opened.contract, opened.profile, 'cmd_enable', 'CLI_LEVEL_CONFIG');
  assert.ok(cfgOnEnable.some((row) => row.verdict === 'fail' && row.statement.includes('CLI_LEVEL_CONFIG') && row.statement.includes('cmd_config')), JSON.stringify(cfgOnEnable));
  const cfgOnConfig = outcomesForMethod(opened.contract, opened.profile, 'cmd_config', 'CLI_LEVEL_CONFIG');
  assert.ok(cfgOnConfig.every((row) => row.verdict === 'pass'), JSON.stringify(cfgOnConfig));

  // The partition's own methods follow the same levels: its enable method refuses a configuration command and names its configuration method.
  const cfgOnSegEnable = outcomesForMethod(opened.contract, opened.profile, 'cmd_seg_enable', 'CLI_LEVEL_CONFIG');
  assert.ok(cfgOnSegEnable.some((row) => row.verdict === 'fail' && row.statement.includes('CLI_LEVEL_CONFIG') && row.statement.includes('cmd_seg_config')), JSON.stringify(cfgOnSegEnable));
  const engOnSegEnable = outcomesForMethod(opened.contract, opened.profile, 'cmd_seg_enable', 'CLI_LEVEL_ENGINEER');
  assert.ok(engOnSegEnable.some((row) => row.verdict === 'fail' && row.statement.includes('CLI_LEVEL_ENGINEER') && row.statement.includes('cmd_eng')), JSON.stringify(engOnSegEnable));
  const cfgOnSegConfig = outcomesForMethod(opened.contract, opened.profile, 'cmd_seg_config', 'CLI_LEVEL_CONFIG');
  assert.ok(cfgOnSegConfig.every((row) => row.verdict === 'pass'), JSON.stringify(cfgOnSegConfig));
  const engOnSegConfig = outcomesForMethod(opened.contract, opened.profile, 'cmd_seg_config', 'CLI_LEVEL_ENGINEER');
  assert.ok(engOnSegConfig.some((row) => row.verdict === 'fail' && row.statement.includes('CLI_LEVEL_ENGINEER') && row.statement.includes('cmd_eng')), JSON.stringify(engOnSegConfig));
});

test('a partition method is bound to its own recipe, including mixed delivery, without asserting a managed identity', () => {
  const docs = levelFixture(true);
  const contract = contractOf(docs.contract);
  const parsed = parseProfile(docs.profile, contract, bedsOf());
  assert.ok(parsed.ok);
  const profile = parsed.profile;
  const slots = goodData();
  slots.steps[0].method = 'cmd_seg_config';
  const input = subjectOf(slots, { contractDoc: docs.contract, profileDoc: docs.profile });
  const base = generationFixture();
  const marker = { segment: { named: false }, identity: { from_plan: true } };
  input.subject.path = base.fields.path;
  const record = {
    test_case_identifier: { id: AUTOID }, expected_results: { slots: [] }, test_inputs: { actions: [] },
    execution_context: { ...marker, depth: 1, quote: base.fields.path![1] },
  };
  const receiptId = 'rec:' + 'b'.repeat(64);
  input.subject.recomposition = { receipt: receiptId, record };
  slots.recomposition = { receipt: receiptId, case_id: AUTOID, slots: [], rebindings: [] };
  const accepted = checkCommandsKnown(input);
  assert.deepEqual(accepted.map(row => row.verdict), ['pass'], JSON.stringify(accepted));
  const receipt = accepted[0].data!;
  assert.deepEqual(receipt.execution_context, marker);
  const fields = { ...base.fields, command_catalog: receipt.command_catalog, ...verifiedContext(undefined, receipt.execution_context) };
  const inside: GenerationInput = { ...base, profile, contract, slots, fields };
  const outside: GenerationInput = { ...base, profile, contract, fields: { ...base.fields, autoid: '990000000000000032' } };
  assert.equal(isManaged(inside), false);
  assert.deepEqual(executionVolumes([inside, outside]).map(group => group.length), [2]);
  const bytes = generateWorkbookSet([inside, outside]);
  const book = coreModel(bytes);
  const read = readWorkbook(book, [inside, outside]);
  assert.ok(read.ok, JSON.stringify(read));
  assert.equal(read.execution_contexts, undefined);
  assert.equal(read.execution_runtime, undefined);
  assert.deepEqual(read.executions.filter(r => r.object === 'widget-seat' && !r.assertion).map(r => r.method), ['cmd_seg_config', 'configure']);
  const plan_set = [inside, outside].map((r, i) => ({
    item: i ? 'doc-1:c-2' : input.subject.item, fields: r.fields, plan: r.slots,
    command_catalog: r.fields.command_catalog, command_identities: r.fields.command_identities,
  }));
  const subject = judgedAtStart({ ...workbookCheckInput(bytes).subject, ...input.subject, fields: base.fields }, plan_set, inside);
  const verified = checkWorkbook({ subject, objects: input.objects });
  assert.deepEqual(verified.map(r => r.verdict), ['pass'], JSON.stringify(verified));
  assert.equal(verified[0].data?.execution_contexts, undefined);
  const sources = [inside, outside].map(r => ({ autoid: r.fields.autoid, plan_run: r.plan_run }));
  const unsuccessful = planUnsuccessfulVolume(sources, new Map([[inside.plan_run, [inside, outside]]]));
  assert.deepEqual(unsuccessful?.bytes, bytes);
  const unbound = { ...inside, fields: { ...fields, execution_context: undefined } };
  assert.equal(readWorkbook(book, [unbound, outside]).ok, false);
  const wrong = { ...inside, slots: goodData() };
  assert.throws(() => generateWorkbook(wrong));
  assert.equal(readWorkbook(book, [wrong, outside]).ok, false);
  const first = book.sheets[0].rows.flatMap(row => row.cells).find(cell => cell.reference === 'F8')!;
  assert.equal(first.text, 'cmd_seg_config');
  first.text = 'cmd_config';
  assert.equal(readWorkbook(book, [inside, outside]).ok, false);
});

test('a verified anonymous global method remains bound to the frozen author action through mixed workbook generation and merge', () => {
  const docs = levelFixture(true), contract = contractOf(docs.contract);
  const parsed = parseProfile(docs.profile, contract, bedsOf());
  assert.ok(parsed.ok);
  const profile = parsed.profile, slots = goodData(), base = generationFixture();
  const marker = { segment: null, identity: { from_plan: true } } as const;
  const sourceAtoms = [{ id: 'a1', kind: 'action', text: '原始配置步骤' }];
  slots.steps[0] = { ...slots.steps[0], method: 'cmd_config', author_step_refs: ['a1'] };
  const receiptId = 'rec:' + 'b'.repeat(64);
  const record = {
    test_case_identifier: { id: AUTOID }, expected_results: { slots: [] }, test_inputs: { actions: [] },
    execution_context: { ...marker, depth: 1, quote: base.fields.path![1] },
  };
  const input = subjectOf(slots, { contractDoc: docs.contract, profileDoc: docs.profile });
  input.subject.path = base.fields.path;
  input.subject.source_atoms = sourceAtoms;
  input.subject.recomposition = { receipt: receiptId, record };
  slots.recomposition = { receipt: receiptId, case_id: AUTOID, slots: [], rebindings: [] };
  const projected = planSubject({ item: { fields: { path: base.fields.path, source_atoms: sourceAtoms } } });
  assert.deepEqual(projected.path, base.fields.path);
  assert.deepEqual(projected.source_atoms, sourceAtoms);

  const accepted = checkCommandsKnown(input);
  assert.deepEqual(accepted.map(row => row.verdict), ['pass'], JSON.stringify(accepted));
  const receipt = accepted[0].data!;
  assert.deepEqual(receipt.execution_context, marker);
  for (const changed of [{ source_atoms: undefined }, { path: ['another path'] }]) {
    assert.ok(checkCommandsKnown({ ...input, subject: { ...input.subject, ...changed } }).every(row => row.verdict !== 'pass'));
  }
  const fields = { ...base.fields, source_atoms: sourceAtoms, command_catalog: receipt.command_catalog, ...verifiedContext(undefined, receipt.execution_context) };
  const inside: GenerationInput = { ...base, profile, contract, slots, fields };
  const outside: GenerationInput = { ...base, profile, contract, fields: { ...base.fields, autoid: '990000000000000032' } };
  assert.equal(isManaged(inside), false);
  assert.deepEqual(executionVolumes([inside, outside]).map(group => group.length), [2]);
  const bytes = generateWorkbookSet([inside, outside]), book = coreModel(bytes);
  const read = readWorkbook(book, [inside, outside]);
  assert.ok(read.ok, JSON.stringify(read));
  assert.equal(read.execution_contexts, undefined);
  assert.equal(read.execution_runtime, undefined);
  assert.deepEqual(read.executions.filter(r => r.object === 'widget-seat' && !r.assertion).map(r => r.method), ['cmd_config', 'configure']);
  const plan_set = [inside, outside].map((r, i) => ({ item: i ? 'doc-1:c-2' : input.subject.item, fields: r.fields, plan: r.slots, command_catalog: r.fields.command_catalog, command_identities: r.fields.command_identities }));
  const unjudged = { ...workbookCheckInput(bytes).subject, ...input.subject, fields: { ...base.fields, source_atoms: sourceAtoms } }, subject = judgedAtStart(unjudged, plan_set, inside);
  const verified = checkWorkbook({ subject, objects: input.objects });
  assert.deepEqual(verified.map(row => row.verdict), ['pass'], JSON.stringify(verified));
  assert.equal(verified[0].data?.execution_contexts, undefined);
  const incomplete = { ...inside, fields: { ...fields, source_atoms: undefined } };
  assert.throws(() => generateWorkbook(incomplete));
  assert.equal(readWorkbook(book, [incomplete, outside]).ok, false);
  const forged = judgedAtStart(unjudged, [{ ...plan_set[0], fields: incomplete.fields }, plan_set[1]], inside);
  assert.ok(checkWorkbook({ subject: forged, objects: input.objects }).every(row => row.verdict !== 'pass'));
  const wrong = { ...inside, slots: { ...slots, steps: [{ ...slots.steps[0], method: 'cmd_seg_config' }, ...slots.steps.slice(1)] } };
  assert.throws(() => generateWorkbook(wrong));
  assert.equal(readWorkbook(book, [wrong, outside]).ok, false);
});
