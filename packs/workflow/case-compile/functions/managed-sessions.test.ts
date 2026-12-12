import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entry, profileDocument } from '../testing/runtime.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { generationFixture } from '../testing/workbook.ts';
import { coreModel, digest, workbookCheckInput } from '../testing/workbook-model.ts';
import { AUTOID, bedsOf, CONTRACT_DOC, contractOf, goodData, MANIFEST_DOC, MINDMAP_MODEL, subjectOf } from './test-support.ts';
import { parseProfile } from './profile.ts';
import { executionContextProof, managedSession, requiredContext, verifiedContext } from './managed-sessions.ts';
import { checkCommandsKnown, checkContractShape } from './checks.ts';
import { generateWorkbook, generateWorkbookSet, type GenerationInput } from './generate.ts';
import { projectItems } from './project.ts';
import { planSubject } from './subject.ts';
import check, { readWorkbook } from './workbook.ts';

const required = { segment: 'area-a', identity: 'observer' };
const session = { ...required, id: 'seat-a', object: 'widget-seat', method: 'managed' };
const other = { ...session, id: 'seat-b', segment: 'area-b' };

function documents(keyword = 'context') {
  const doc = structuredClone(CONTRACT_DOC);
  const source = 'src:' + 'd'.repeat(64) + '/json@1/p';
  doc.types.context = { declaration: { name: 'context', catalog_type: 'enum', declaration: source + '/types/context', grammar: 'runtime-contract@2' }, values: [session.id, other.id] };
  doc.roles.execution_context = { source: source + '/roles/execution_context' };
  doc.effects.effect_0.roles.push('execution_context');
  doc.entries.push({
    ...entry(session.object, session.method, [
      { name: 'line', kind: 'positional_only', required: true, default: null },
      { name: keyword, kind: 'keyword_only', required: true, default: null },
    ]),
    typed_authority: { source: source + '/methods/managed', parameters: { line: { type: 'text', role: 'device_cli' }, [keyword]: { type: 'context', role: 'execution_context' } }, effects: ['effect_0'] },
  });
  const contractDoc = signTypedRuntime(doc);
  const base = profileDocument(contractDoc);
  const method = { object: session.object, method: session.method, parameters: { line: 'device_cli', [keyword]: 'execution_context' } };
  const profileDoc = { ...base, allowed: [...base.allowed, method], execution_contexts: [session, other] };
  return { contractDoc, profileDoc };
}

test('the seat exposes only registered contexts from its enabled method and declared enum', () => {
  const { contractDoc, profileDoc } = documents();
  const parse = (execution_contexts: unknown) => parseProfile({ ...profileDoc, execution_contexts }, contractOf(contractDoc), bedsOf());
  const result = parse(profileDoc.execution_contexts);
  assert.ok(result.ok, JSON.stringify(result));
  assert.deepEqual(managedSession(result.profile, session.object, session.method, session.id), session);
  assert.equal(managedSession(result.profile, session.object, 'configure', session.id), undefined);
  assert.equal(managedSession(result.profile, 'widget-host', session.method, session.id), undefined);
  for (const invalid of [null, [session, session], [{ ...session, id: 'other' }], [{ ...session, method: 'configure' }],
    [{ ...session, extra: 'unlisted' }], [session, { ...session, id: other.id }], [session, { ...other, id: session.id }]]) {
    assert.equal(parse(invalid).ok, false);
  }
  const preparation = [{ object: session.object, method: session.method, args: ['widget health interval 60'], keywords: { context: session.id } }];
  assert.equal(parseProfile({ ...profileDoc, preparation }, contractOf(contractDoc), bedsOf()).ok, false);
});

test('a managed selector with an alias cannot bypass the profile by omitting the authorization list', () => {
  const { contractDoc, profileDoc } = documents('unbound');
  assert.equal(parseProfile({ ...profileDoc, execution_contexts: undefined }, contractOf(contractDoc), bedsOf()).ok, false);
});

function fixture() {
  const docs = documents(), contract = contractOf(docs.contractDoc);
  const profile = parseProfile(docs.profileDoc, contract, bedsOf());
  assert.ok(profile.ok, JSON.stringify(profile));
  const slots = goodData();
  slots.steps[0].method = session.method;
  slots.steps[0].keywords.context = session.id;
  const input = subjectOf(slots, docs);
  input.subject.execution_context = required;
  const base = generationFixture();
  const recipe: GenerationInput = { ...base, contract, profile: profile.profile, slots, fields: { ...base.fields, execution_context: required } };
  return { recipe, input, docs };
}

test('a declared ancestor context is frozen for the case and is not selected from a plan', () => {
  const { contractDoc, profileDoc } = documents();
  const model = structuredClone(MINDMAP_MODEL);
  Object.assign(model.nodes[1].data, { execution_context: required });
  const run = projectItems({ inputs: [
    { slot: 'subject', parser: 'kityminder@1', sha256: 'a'.repeat(64), model },
    { slot: 'profile', model: profileDoc }, { slot: 'inventory', model: MANIFEST_DOC }, { slot: 'contract', model: contractDoc },
  ], parameters: { autoid: AUTOID }, context: { leases: { entries: [] } } }) as { items: unknown[]; groups: typeof profileDoc[] };
  assert.deepEqual(run.groups[0].execution_contexts, profileDoc.execution_contexts);
  assert.deepEqual(planSubject({ item: run.items[0], context: run, execution_context: other }).execution_context, required);
});

test('an interpretation needs citation fields and cannot overwrite an authored context', () => {
  const claim = { record: { execution_context: { ...required, depth: 1, quote: 'area-a / observer' } } };
  assert.deepEqual(requiredContext(undefined, claim), required);
  assert.equal(requiredContext(required, claim), null);
  assert.equal(requiredContext(null, claim), null);
  assert.equal(requiredContext(undefined, { record: { execution_context: required } }), null);
  assert.deepEqual(verifiedContext(undefined, required), { execution_context: required });
  assert.deepEqual(verifiedContext(required, undefined), { execution_context: null });
  assert.deepEqual(verifiedContext(required, { ...required, identity: 'other' }), { execution_context: null });
});

test('a managed command cannot fall back to the global method, another context or an unbound cleanup', () => {
  const { recipe, input } = fixture();
  const accepted = checkCommandsKnown(input);
  assert.deepEqual(accepted.map(row => row.verdict), ['pass']);
  assert.deepEqual(accepted[0].data?.execution_context, required);
  for (const change of ['global', 'different', 'missing', 'cleanup']) {
    const slots = structuredClone(recipe.slots);
    if (change === 'global') slots.steps[0] = goodData().steps[0];
    if (change === 'different') slots.steps[0].keywords.context = other.id;
    if (change === 'missing') delete slots.steps[0].keywords.context;
    if (change === 'cleanup') slots.steps.push({ ...goodData().steps[0], cleanup: true });
    const attempt = { ...input, subject: { ...input.subject, data: slots } };
    assert.ok(checkContractShape(attempt).some(row => row.verdict === 'fail'), change);
    assert.throws(() => generateWorkbook({ ...recipe, slots }));
  }
  for (const absent of [null, undefined, { ...required, identity: 'unknown' }]) {
    const attempt = { ...input, subject: { ...input.subject, execution_context: absent } };
    assert.deepEqual(checkCommandsKnown(attempt).map(row => row.verdict), ['inconc']);
  }
});

test('a managed method still refuses parameters declared as credentials', () => {
  const { input } = fixture();
  const catalog = input.subject.command_catalog as { policy: Record<string, unknown> };
  catalog.policy = { ...catalog.policy, credentials: [{ command_prefix: '/commands/widget/health/interval', parameter: 0, source: 'synthetic parameter' }] };
  assert.ok(checkCommandsKnown(input).some(row => row.verdict === 'fail'));
});

test('an unrelated keyword on the global method is not disclosed as a managed context identifier', () => {
  const { input, recipe } = fixture();
  recipe.slots.steps[0] = { ...goodData().steps[0], keywords: { context: 'unrelated-value' } };
  const result = checkCommandsKnown(input);
  assert.ok(result.some(row => row.verdict === 'fail'));
  assert.ok(!JSON.stringify(result).includes('unrelated-value'));
});

test('the workbook check binds actual decoded row, case, context and command, with no inferred register content', () => {
  const { recipe, input } = fixture();
  const bytes = generateWorkbook(recipe), base = workbookCheckInput(bytes);
  const proof = { row: 8, object: session.object, method: session.method, context: session.id, ...required, command_sha256: digest(Buffer.from(recipe.slots.steps[0].args[0])) };
  const checked = check({ subject: { ...base.subject, ...input.subject, fields: recipe.fields }, objects: input.objects });
  assert.deepEqual(checked.map(r => r.verdict), ['pass'], JSON.stringify(checked));
  const contexts = checked[0].data?.execution_contexts as Record<string, unknown>;
  assert.deepEqual(contexts[AUTOID], [proof]);
  const otherCase = { ...recipe, fields: { ...recipe.fields, autoid: '990000000000000032' } };
  const model = coreModel(generateWorkbookSet([recipe, otherCase]));
  const read = readWorkbook(model, [recipe, otherCase]);
  assert.ok(read.ok, JSON.stringify(read));
  assert.deepEqual(read.execution_contexts?.[otherCase.fields.autoid], [{ ...proof, row: 13 }]);
  const row = read.executions[0], template = 'widget health interval {0}';
  assert.deepEqual(executionContextProof(recipe.profile, recipe.contract, { ...row, i: 'saved', args: [template] }),
    { ...proof, input_register: 'saved', command_sha256: digest(Buffer.from(template)) });
  const g = model.sheets[0].rows.flatMap(r => r.cells).find(c => c.reference === 'G8')!;
  g.text = g.text.replace(session.id, other.id);
  assert.equal(readWorkbook(model, [recipe, otherCase]).ok, false);
});
