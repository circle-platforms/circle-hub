import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contractFixture } from '../testing/contract-lookup-fixture.ts';
import { withoutDefaults } from './plan-defaults.ts';
import { formProblems, lowerPlanIrRecord, normalizeRunnerOptionKeywords, resolveGroupInputs } from './plan-ir.ts';
import { decodeG, encodeG } from './generated/skills/runner-workbook/workbook-writer/g-syntax.ts';
import type { RuntimeContract, RuntimeEntry } from './runtime-contract.ts';
import type { AllowedCall, RuntimeProfile } from './profile.ts';

const hostCall = (timeout: string | number = '5') => ({ object: 'widget-host', method: 'shell', args: ['synthetic procedure'], keywords: { timeout } });

const plan = (timeout: string | number = '5') => ({
  schema: 'plan-ir@1', item: 'synthetic', handling: 'handled', text: '05',
  cleanup_mode: 'none', steps: [{ ...hostCall(timeout), description: '05' }], expects: [],
});

function frozen() {
  const { contract, profile, inventory } = contractFixture();
  const run = { root: 'a'.repeat(64), groups: [{ kind: 'case-compile', contract, profile, manifest: inventory }] };
  const parsed = resolveGroupInputs(run);
  assert.ok(parsed);
  return { run, ...parsed };
}

test('Plan IR lowers an exactly typed runner option to its runner integer without changing the input', () => {
  const { run, contract, profile } = frozen();
  const ir = plan();
  const original = structuredClone(ir);
  const lowered = lowerPlanIrRecord(ir, { run });
  assert.ok(lowered.ok);
  const [width, ...steps] = lowered.value.slots!.plan[0]!.data.steps as Array<ReturnType<typeof hostCall> & { description: string }>;
  assert.match(String(width!.args[0]), /^stty cols/, 'the program widens the terminal of the host first');
  assert.deepEqual(steps, [{ ...original.steps[0], keywords: { timeout: 5 } }]);
  assert.deepEqual(ir, original);
  const cell = encodeG(steps[0]!, { keywordNames: ['timeout'] });
  const decoded = decodeG(cell);
  assert.deepEqual(decoded.args, original.steps[0]!.args);
  assert.deepEqual({ ...decoded.keywords }, { timeout: 5 });
  assert.equal(decodeG('timeout=' + original.steps[0]!.keywords.timeout).keywords.timeout, 5);

  const block = { id: 'source', kind: 'OBSERVE_ONLY', call: hostCall(), description: '05' };
  const blocks = { ...ir, steps: [], blocks: [block], manual_cleanup_blocks: [{ step_or_block_id: 'source', call: hostCall(), reason: '05', rationale: '05' }] };
  const normalized = normalizeRunnerOptionKeywords(blocks, contract, profile);
  assert.deepEqual(normalized, { ...blocks, blocks: [{ ...block, call: hostCall(5) }] });
  assert.equal(block.call.keywords.timeout, '5');
});

// Thirteen of fourteen writers looked for a place for what they could not settle, and what one said when it handed the plan back was read by nobody.
test('what a writer could not settle stands in its draft for the next one, and nothing of it is sent', () => {
  const { run } = frozen(), told = { ...plan(), unsettled: ['合成：设备的回答里没有写单位'] }, lowered = lowerPlanIrRecord(told, { run }), without = lowerPlanIrRecord(plan(), { run });
  assert.ok(lowered.ok && without.ok);
  assert.deepEqual(lowered.value, without.value);
  assert.deepEqual(withoutDefaults(told, undefined, null).unsettled, told.unsettled, 'the draft goes back to a writer with it');
  assert.deepEqual(formProblems({ ...plan(), unsettled: '合成' }).map((row) => row.pointer), ['/unsettled']);
});

test('the runner option retains every noncanonical, unsafe or out-of-contract spelling', () => {
  const { contract, profile } = frozen();
  for (const value of ['05', '００５', '５', '٥', ' 5', '5 ', '+5', '-5', '5.0', '5e0', '0', '9', '9007199254740991', '9007199254740992', '', 5]) {
    const ir = plan(value);
    assert.deepEqual(normalizeRunnerOptionKeywords(ir, contract, profile), ir, JSON.stringify(value));
  }
  const foreign = { ...plan(), schema: 'synthetic-other' };
  assert.deepEqual(normalizeRunnerOptionKeywords(foreign, contract, profile), foreign);
  const skipped = { ...plan(), handling: 'skipped', reason: 'synthetic' };
  assert.deepEqual(normalizeRunnerOptionKeywords(skipped, contract, profile), skipped);
  const positional = { ...plan(), steps: [{ ...hostCall(), args: ['5'], keywords: {} }] };
  assert.deepEqual(normalizeRunnerOptionKeywords(positional, contract, profile), positional);
  const noRun = lowerPlanIrRecord(plan(), { run: { groups: [] } });
  assert.ok(!noRun.ok && noRun.problems.some(problem => problem.code === 'missing_input'));
});

test('an absent signature, address, wrong role, keyword ambiguity or redacted input retains its original value', () => {
  const { contract, profile } = frozen();
  type Configuration = { contract: RuntimeContract; profile: RuntimeProfile; method: RuntimeEntry; call: AllowedCall };
  const environment = (): Configuration => {
    const c = structuredClone(contract), p = structuredClone(profile);
    return { contract: c, profile: p, method: c.enabled.find(row => row.object === 'widget-host' && row.method === 'shell')!,
      call: p.allowed.find(row => row.object === 'widget-host' && row.method === 'shell')! };
  };
  const cases: Array<[string, (config: Configuration) => void]> = [
    ['no declared authority', c => { c.method.authority = null; }],
    ['different declared role', c => { c.method.authority!.parameters.timeout!.role = 'host_shell'; }],
    ['different profile role', c => { c.call.parameters.timeout = 'host_shell'; }],
    ['no permitted profile call', c => { c.profile.allowed = c.profile.allowed.filter(call => call !== c.call); }],
    ['no enabled method', c => { c.contract.enabled = c.contract.enabled.filter(method => method !== c.method); }],
    ['role has no effect', c => { c.method.authority!.effects[0]!.roles = c.method.authority!.effects[0]!.roles.filter(role => role !== 'runner_option'); }],
    ['text parameter', c => { c.method.authority!.parameters.timeout!.type.declaration.catalog_type = 'string'; }],
    ['integer address prefix', c => { c.method.authority!.parameters.timeout!.type.address_kind = 'ipv4_prefix'; }],
    ['role declares a bed member', c => { c.method.authority!.roles.runner_option!.bed_member = true; }],
    ['redacted parameter', c => { c.method.parameters.find(parameter => parameter.name === 'timeout')!.redacted = true; }],
    ['positional-only parameter', c => { c.method.parameters.find(parameter => parameter.name === 'timeout')!.kind = 'positional_only'; }],
    ['never supplied', c => { c.call.unsupplied = ['timeout']; }],
    ['no declared type', c => { delete c.method.authority!.parameters.timeout; }],
  ];
  const ir = plan();
  for (const [description, change] of cases) {
    const config = environment();
    change(config);
    assert.deepEqual(normalizeRunnerOptionKeywords(ir, config.contract, config.profile), ir, description);
  }
  const ambiguous = environment();
  ambiguous.method.parameters.find(parameter => parameter.name === 'timeout')!.kind = 'positional_or_keyword';
  const duplicate = { ...ir, steps: [{ ...hostCall(), args: ['synthetic', '5'] }] };
  assert.deepEqual(normalizeRunnerOptionKeywords(duplicate, ambiguous.contract, ambiguous.profile), duplicate);
  const unknownKeyword = { ...ir, steps: [{ ...hostCall(), keywords: { timeout: '5', unknown: '1' } }] };
  assert.deepEqual(normalizeRunnerOptionKeywords(unknownKeyword, contract, profile), unknownKeyword);
});
