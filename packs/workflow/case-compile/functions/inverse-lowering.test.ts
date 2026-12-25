import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalog, fixture, policy as alternatives } from '../testing/inverse-alternatives.ts';
import { groupFromSubject } from '../testing/frozen-run.ts';
import { lockedTreeOf } from '../testing/locked-tree.ts';
import { documents, session, other } from '../testing/managed.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { checkCommandsKnown } from './checks.ts';
import { lowerPlanIrRecord } from './plan-ir.ts';
import { runtimeDigest } from './runtime-contract.ts';
import { profileDocument } from '../testing/runtime.ts';
import { editSubjectDoc, MANIFEST_DOC } from './test-support.ts';

const policy = {
  schema: 'command-policy@1', read_only: [],
  inverse_rules: [{ source_prefix: '/commands/no', inverse_prefix: '/commands' }, { source_prefix: '/commands', inverse_prefix: '/commands/no' }],
};
const create = 'demo pool add one 10', drop = 'no demo pool add one', again = 'demo pool add one 12';
const call = (line: string) => ({ object: 'widget-seat', method: 'configure', args: [line], keywords: {} });
const ir = { schema: 'plan-ir@1', item: 'synthetic', handling: 'handled' };
function env(rules: unknown = policy, input = fixture([], rules), flat = catalog) {
  const { group, sources, objects } = groupFromSubject(input);
  return { run: { root: flat.root, command_policy: rules, groups: [group], sources }, catalog: lockedTreeOf(flat), objects };
}
function lower(lines: string[], context = env()) {
  return lowerPlanIrRecord({ ...ir, steps: lines.map(call) }, context);
}
function lowered(lines: string[], context = env()) {
  const result = lower(lines, context);
  assert.ok(result.ok, JSON.stringify(result));
  return result.value.slots!.plan[0].data.steps as Array<{ args: string[]; cleanup?: true; keywords: Record<string,string> }>;
}

test('the lowerer and the verifier replay repeated changes without discarding authored removals', () => {
  for (const [original, expected] of [
    [[create, drop, again, drop], []],
    [[drop, create, drop, again], [drop]],
    [[create, again, drop], [drop]],
    [[create, 'demo pool add two 7', drop], ['no demo pool add two']],
    [['demo pool add "name with spaces" 5'], ['no demo pool add "name with spaces"']],
  ]) {
    const steps = lowered(original);
    assert.deepEqual(steps.filter(s => !s.cleanup).map(s => s.args[0]), original);
    assert.deepEqual(steps.filter(s => s.cleanup).map(s => s.args[0]), expected);
    const verified = checkCommandsKnown(fixture(steps.map(s => s.cleanup ? { line: s.args[0], cleanup: true } : s.args[0]), policy));
    assert.ok(verified.length && verified.every(v => v.verdict === 'pass'), JSON.stringify(verified));
  }
});

test('an authored sequence of sixteen blocks with two completed changes needs no appended cleanup', () => {
  const lines = [...Array<string>(12).fill('demo feature off'), create, drop, again, drop];
  const blocks = lines.map((line, i) => ({ id: 'op' + i, kind: 'CONFIG', call: call(line) }));
  const result = lowerPlanIrRecord({ ...ir, blocks }, env({ ...policy, read_only: ['/commands/demo/feature'] }));
  assert.ok(result.ok);
  assert.deepEqual(result.value.slots!.plan[0].data.blocks, blocks);
});

test('only live sources get appended in reverse order, preserving their ids, author references and register bindings', () => {
  const blocks = [create, drop, again, 'demo pool add {} 7'].map((line, i) => ({
    id: 'change' + i, kind: 'CONFIG', call: call(line), author_step_refs: ['source' + i], ...(i === 3 ? { input_register: 'selected' } : {}),
  }));
  const result = lowerPlanIrRecord({ ...ir, blocks }, env());
  assert.ok(result.ok);
  const output = result.value.slots!.plan[0].data.blocks as Record<string, any>[];
  assert.deepEqual(output.slice(0, 4), blocks);
  assert.deepEqual(output.slice(4).map(b => [b.id, b.kind, b.cleanup, b.call.args[0], b.author_step_refs[0], b.input_register]), [
    ['cleanup_change3', 'CONFIG', true, 'no demo pool add {}', 'source3', 'selected'],
    ['cleanup_change2', 'CONFIG', true, drop, 'source2', undefined],
  ]);
});

test('no inverse is guessed for a missing signature, a non-unique arity or an out-of-scope effect', () => {
  const ambiguous = structuredClone(catalog);
  ambiguous.entries[1].signatures.push({ id: '2', reference: 'src:' + catalog.root + '/xml@1/x/commands/also/arguments', params: [] });
  const restricted = editSubjectDoc(fixture([], policy), 'contract', doc => {
    doc.effects.effect_0.command_scope = ['/commands/demo/pool'];
    doc.contract_sha256 = runtimeDigest(doc);
  });
  for (const context of [
    env(policy, fixture([]), ambiguous), env(policy, restricted),
    { ...env(), catalog: undefined },
  ]) {
    const result = lowerPlanIrRecord({ ...ir, steps: [call(create)] }, context);
    assert.ok(!result.ok && result.problems.some(p => p.code === 'cleanup_inverse_unknown' && p.pointer === '/steps/0'));
  }
  assert.deepEqual(lowered([create], env({ ...policy, inverse_rules: [] })).map(s => s.args[0]), [create], 'without a rule of the product nothing is added, and the check of the plan says that nothing undoes the command');
  assert.equal(lower([drop]).ok, false);
  assert.deepEqual(lowered([create], env(alternatives, fixture([]), ambiguous)).at(-1)!.args, [drop]);
});

// The owner's answer of 2026-12-20 (item 8): a position the product declares as a credential does not stop the inverse from being proposed.
test('an inverse that carries a position the product declares as a credential is still proposed', () => {
  const declared = env({ ...policy, credentials: [{ command_prefix: '/commands/no', parameter: 0, source: 'synthetic' }] });
  assert.deepEqual(lowered([create], declared).at(-1)!.args, lowered([create], env()).at(-1)!.args);
});

test('only an enum or sibling the locked grammar declares can supply an alternative', () => {
  const steps = lowered(['demo feature on', 'demo switch on', 'demo pool add on 3'], env(alternatives));
  assert.deepEqual(steps.slice(3).map(s => s.args[0]), ['no demo pool add on', 'demo switch off', 'demo feature off']);
});

test('operations on a different seat or in a different segment cannot discharge an inverse', () => {
  const docs = documents();
  delete docs.contractDoc.effects.effect_0.commands;
  docs.contractDoc.effects.effect_0.command_scope = ['/commands/demo', '/commands/no/demo'];
  const device = 'widget-seat-b';
  docs.contractDoc.objects.push({ name: device, status: 'enabled' });
  docs.contractDoc.entries.push({ ...docs.contractDoc.entries.find(e => e.e === session.object && e.f === 'configure')!, e: device });
  const contract = signTypedRuntime(docs.contractDoc), e = env();
  const profile = docs.profileDoc;
  profile.workbook.template = profileDocument(contract).workbook.template;
  profile.seats.push({ object: device, device: 'dut1', ordinal: 1 });
  profile.allowed.push({ object: device, method: 'configure', parameters: { line: 'device_cli' }, reviewed: true });
  const run = { ...e.run, groups: [{ kind: 'case-compile', contract, profile, manifest: MANIFEST_DOC }] };
  const managed = (line: string, id: string) => ({ ...call(line), method: session.method, keywords: { context: id } });
  const first = managed(create, session.id);
  const same = lowerPlanIrRecord({ ...ir, steps: [first, managed(drop, session.id)] }, { ...e, run });
  assert.ok(same.ok, JSON.stringify(same));
  assert.equal((same.value.slots!.plan[0].data.steps as unknown[]).length, 2);
  for (const later of [managed(drop, other.id), call(drop), { ...call(drop), object: device }]) {
    const result = lowerPlanIrRecord({ ...ir, steps: [first, later] }, { ...e, run });
    assert.equal(result.ok, false);
  }
});
