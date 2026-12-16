import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture as blockFixture, call, plan, assertion, BLOCK_ROOT, EXPECTED_REF } from '../testing/blocks.ts';
import { entry } from '../testing/runtime.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { templateDocument } from '../testing/template.ts';
import { parseRuntimeContract } from './runtime-contract.ts';
import { parseProfile } from './profile.ts';
import { parseManifest } from './manifest.ts';
import { readSlots, type PlanSlots } from './slots.ts';
import { assertionTarget } from './block-runtime.ts';
import { checkContractShape, checkExpectedSources } from './checks.ts';
import { generateWorkbook, generateWorkbookSet, type GenerationInput } from './generate.ts';
import { readWorkbook } from './workbook.ts';
import { coreModel } from '../testing/workbook-model.ts';

const EXACT_LITERAL = 'exact+value.[x](200)$\\ok';

interface EqualsEnv {
  contractDoc: Record<string, any>;
  profileDoc: Record<string, any>;
  contract: GenerationInput['contract'];
  profile: GenerationInput['profile'];
  fields: GenerationInput['fields'];
  subject: (data: unknown, extra?: Record<string, unknown>) => ReturnType<ReturnType<typeof blockFixture>['subject']>;
}

function equalsEnv(options: { blockModel?: boolean; matching?: string; omitOperator?: boolean; omitAllowed?: boolean; duplicateOperator?: boolean } = {}): EqualsEnv {
  const base = blockFixture();
  const doc = structuredClone(base.contractDoc) as Record<string, any>;
  const source = 'src:' + BLOCK_ROOT + '/json@1/p';
  doc.entries.push({
    ...entry('check', 'equals_exact', [
      { name: 'expected', kind: 'positional_only', required: true, default: null },
      { name: 'result', kind: 'positional_only', required: true, default: null },
    ]),
    dispatch: 'checkpoint_two_argument',
    typed_authority: {
      source: source + '/methods/equals_exact',
      parameters: {
        expected: { type: 'text', role: 'literal_assertion' },
        result: { type: 'text', role: 'executor_return' },
      },
      effects: ['checkpoint'],
    },
  });
  if (!options.omitOperator) {
    const row = { op: 'equals', expected: 'literal', object: 'check', method: 'equals_exact', matching: options.matching ?? 'exact_text' };
    doc.runtime.block_model.operators.push(row);
    if (options.duplicateOperator) doc.runtime.block_model.operators.push({ ...row });
  }
  const signed = signTypedRuntime(doc);
  const contract = parseRuntimeContract(signed);
  assert.ok(contract.ok, JSON.stringify(contract));
  const beds = parseManifest(base.inventory);
  assert.ok(beds.ok);
  const profileDoc = structuredClone(base.profileDoc) as Record<string, any>;
  profileDoc.block_model = options.blockModel ?? true;
  if (!profileDoc.block_model) {
    profileDoc.allowed = profileDoc.allowed.filter((row: { method: string; parameters: Record<string, string> }) =>
      !Object.values(row.parameters).includes('literal_assertion') || row.method === 'literal' || row.method === 'not_found',
    );
  }
  if (!options.omitAllowed) {
    profileDoc.allowed.push({
      object: 'check',
      method: 'equals_exact',
      reviewed: true,
      parameters: { expected: 'literal_assertion', result: 'executor_return' },
    });
  }
  profileDoc.workbook.template = templateDocument(profileDoc.workbook, contract.contract.runtimeVersion, contract.contract.pinned.identity);
  const profile = parseProfile(profileDoc, contract.contract, beds.beds);
  assert.ok(profile.ok, JSON.stringify(profile));
  const quote = { reference: EXPECTED_REF, text: EXACT_LITERAL };
  const fields = { ...base.fields, expected_nodes: [{ ...quote, declaration: { op: 'equals', literal: EXACT_LITERAL } }] };
  const subject = (data: unknown, extra: Record<string, unknown> = {}) =>
    base.subject(data, { contract: signed, profile: profileDoc, expected_nodes: fields.expected_nodes, ...extra });
  return { contractDoc: signed, profileDoc, contract: contract.contract, profile: profile.profile, fields, subject };
}

function flatEqualsPlan(): PlanSlots {
  return {
    bucket: 'bed-a',
    blocks: [],
    steps: [call()],
    expects: [{ op: 'equals', text: EXACT_LITERAL, quote: { reference: EXPECTED_REF, text: EXACT_LITERAL }, after: 1 }],
    replacements: [],
  };
}

function blockEqualsPlan(): PlanSlots {
  return plan([{
    kind: 'OBSERVE_ASSERT',
    id: 'observe',
    call: call(),
    assertions: [{ ...assertion('eqA', 'observe', 'equals'), literal: EXACT_LITERAL, quote: { reference: EXPECTED_REF, text: EXACT_LITERAL } }],
  }]);
}

function makeRecipe(env: EqualsEnv, slots: PlanSlots, autoid = 'SYN-BLOCK-1'): GenerationInput {
  return {
    slots,
    fields: { ...env.fields, autoid },
    contract: env.contract,
    profile: env.profile,
    plan_run: 'run_00000000000000000000000000',
    build: 'SYN_ORBIT_10_8_1',
  };
}

test('readSlots accepts op: equals on flat expects and rejects invalid op values', () => {
  const valid = readSlots(flatEqualsPlan());
  assert.equal(valid.ok, true, JSON.stringify(valid));
  if (valid.ok) assert.equal(valid.slots.expects[0].op, 'equals');

  for (const bad of ['EQUALS', 'found', 'exact_text', '']) {
    const mutated = flatEqualsPlan();
    (mutated.expects[0] as unknown as Record<string, unknown>).op = bad;
    const rejected = readSlots(mutated);
    assert.equal(rejected.ok, false);
    if (!rejected.ok) assert.ok(rejected.problems.some((problem) => problem.pointer === '/expects/0/op'), JSON.stringify(rejected.problems));
  }
});

for (const blockModel of [false, true]) {
  test(`flat expects op: equals works with block_model=${blockModel} and round-trips exact_text without regex escaping`, () => {
    const env = equalsEnv({ blockModel });
    const exactPlan = flatEqualsPlan();
    const defaultPlan: PlanSlots = {
      bucket: 'bed-a',
      blocks: [],
      steps: [call()],
      expects: [{ text: EXACT_LITERAL, quote: { reference: EXPECTED_REF, text: EXACT_LITERAL }, after: 1 }],
      replacements: [],
    };
    assert.ok(checkContractShape(env.subject(exactPlan)).every((row) => row.verdict === 'pass'));
    assert.ok(checkExpectedSources(env.subject(exactPlan)).every((row) => row.verdict === 'pass'));

    const inputs = [makeRecipe(env, exactPlan, 'SYN-BLOCK-1'), makeRecipe(env, defaultPlan, 'SYN-BLOCK-2')];
    const model = coreModel(generateWorkbookSet(inputs));
    const read = readWorkbook(model, inputs);
    assert.equal(read.ok, true, JSON.stringify(read));
    if (!read.ok) return;
    const assertions = read.executions.filter((row) => row.assertion);
    assert.deepEqual(assertions.map((row) => [row.object, row.method, row.args]), [
      ['check', 'equals_exact', [EXACT_LITERAL]],
      ['check', 'literal', [EXACT_LITERAL]],
    ]);

    for (const corruption of ['method', 'literal'] as const) {
      const broken = structuredClone(model);
      const row = broken.sheets[0].rows.find((candidate) => candidate.cells.some((cell) => cell.reference.startsWith('F') && cell.text === 'equals_exact'))!;
      if (corruption === 'method') row.cells.find((cell) => cell.reference.startsWith('F'))!.text = 'literal';
      else row.cells.find((cell) => cell.reference.startsWith('G'))!.text = EXACT_LITERAL + '!';
      const badRead = readWorkbook(broken, inputs);
      assert.equal(badRead.ok, false);
      if (!badRead.ok) assert.ok(badRead.problems.some((problem) => problem.rule === 'assertion'), JSON.stringify(badRead.problems));
    }
  });
}

test('block OBSERVE_ASSERT op: equals round-trips with author declaration and typed criteria', () => {
  const env = equalsEnv({ blockModel: true });
  const slots = blockEqualsPlan();
  assert.ok(checkContractShape(env.subject(slots)).every((row) => row.verdict === 'pass'));
  assert.ok(checkExpectedSources(env.subject(slots)).every((row) => row.verdict === 'pass'));

  const recipe = makeRecipe(env, slots);
  const read = readWorkbook(coreModel(generateWorkbook(recipe)), recipe);
  assert.equal(read.ok, true, JSON.stringify(read));
  if (!read.ok) return;
  const assertions = read.executions.filter((row) => row.assertion);
  assert.deepEqual(assertions.map((row) => [row.object, row.method, row.args]), [['check', 'equals_exact', [EXACT_LITERAL]]]);

  const descriptiveQuote = { reference: EXPECTED_REF, text: '返回完整状态等于目标值' };
  const judged = plan([{
    kind: 'OBSERVE_ASSERT',
    id: 'observe',
    call: call(),
    assertions: [{ ...assertion('eqB', 'observe', 'equals'), literal: EXACT_LITERAL, quote: descriptiveQuote, criterion: 'c_eq' }],
  }]);
  judged.criteria = [{
    id: 'c_eq',
    expectation: EXPECTED_REF,
    quote: descriptiveQuote,
    kind: 'literal',
    operator: 'equals',
    literal: EXACT_LITERAL,
    rationale: '整段输出必须严格等于目标值',
    scope_root: BLOCK_ROOT,
  }];
  const expectedOutcome = checkExpectedSources(env.subject(judged, { expected_nodes: [descriptiveQuote] }));
  assert.ok(expectedOutcome.every((row) => row.verdict === 'pass'), JSON.stringify(expectedOutcome));
});

for (const [label, opts] of [
  ['contract omits equals operator', { omitOperator: true }],
  ['contract declares equals with literal matching instead of exact_text', { matching: 'literal' }],
  ['contract declares equals with escaped_literal matching instead of exact_text', { matching: 'escaped_literal' }],
  ['profile does not allow equals method', { omitAllowed: true }],
  ['contract declares duplicate equals operators', { duplicateOperator: true }],
] as const) {
  test(`op: equals stays inconc and refuses generation when ${label}`, () => {
    const env = equalsEnv({ blockModel: true, ...opts });
    for (const [kind, slots] of [['flat', flatEqualsPlan()], ['block', blockEqualsPlan()]] as const) {
      const shape = checkContractShape(env.subject(slots));
      const sources = checkExpectedSources(env.subject(slots));
      assert.ok(shape.some((row) => row.verdict === 'inconc' && row.reason === 'missing_input'), `${kind} shape: ${JSON.stringify(shape)}`);
      assert.ok(shape.every((row) => row.verdict !== 'pass'), `${kind} shape must not pass`);
      assert.ok(sources.some((row) => row.verdict === 'inconc' && row.reason === 'missing_input'), `${kind} sources: ${JSON.stringify(sources)}`);
      assert.ok(sources.every((row) => row.verdict !== 'pass'), `${kind} sources must not pass`);
      assert.throws(() => generateWorkbook(makeRecipe(env, slots)), `${kind} generateWorkbook must refuse`);
    }
  });
}

test('exact_text matching is rejected for non-equals, non-differs operators', () => {
  const base = blockFixture();
  const doc = structuredClone(base.contractDoc) as Record<string, any>;
  doc.runtime.block_model.operators = doc.runtime.block_model.operators.map((row: Record<string, any>) =>
    row.op === 'abs_found' && row.expected === 'literal' ? { ...row, matching: 'exact_text' } : row,
  );
  const parsed = parseRuntimeContract(signTypedRuntime(doc));
  assert.ok(parsed.ok);
  assert.equal(assertionTarget(parsed.contract, base.profile, {
    operator: 'abs_found',
    text: 'ok',
    quote: { reference: EXPECTED_REF, text: 'ok' },
    after: 1,
  }), null);
});
