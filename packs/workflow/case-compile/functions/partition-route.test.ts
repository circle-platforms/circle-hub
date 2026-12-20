import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entry, profileDocument } from '../testing/runtime.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { COMMAND_CATALOG, CONTRACT_DOC, bedsOf, contractOf } from './test-support.ts';
import { parseProfile, type RuntimeProfile } from './profile.ts';
import { validContext } from './execution-context.ts';
import { executionContextGaps, executionContextProof, requiredContext, verifiedContext } from './managed-sessions.ts';
import { isPartitionRoute, legacyCall, type PartitionRoute } from './partition-route.ts';
import { planCommands } from './plan-commands.ts';
import type { PlanStep } from './slots.ts';

const route: PartitionRoute = { segment: { named: false }, identity: { from_plan: true } };
const claim = { ...route, depth: 1, quote: 'synthetic unnamed partition' };
const recomposition = (execution_context: unknown = claim) => ({ record: { execution_context } });
const selected: PlanStep = { object: 'widget-seat', method: 'cmd_seg_config', args: ['widget health interval 60'], keywords: {} };
const global: PlanStep = { ...selected, method: 'cmd_enable' };

function fixture() {
  const doc = structuredClone(CONTRACT_DOC) as any;
  const base = doc.entries.find((row: { e: string; f: string }) => row.e === 'widget-seat' && row.f === 'configure');
  for (const [object, methods] of [
    ['widget-seat', ['cmd_config', 'cmd_enable', 'cmd_eng', 'cmd_seg_config', 'cmd_seg_enable']],
    ['widget-peer', ['cmd_seg_config', 'cmd_seg_enable']],
  ] as const) {
    if (object === 'widget-peer') doc.objects.push({ name: object, status: 'enabled' });
    for (const method of methods) doc.entries.push({
      ...entry(object, method, [{ name: 'line', kind: 'positional_only', required: true, default: null }]),
      dispatch: 'cmd_primitive',
      typed_authority: {
        source: base.typed_authority.source,
        parameters: { line: structuredClone(base.typed_authority.parameters.line) },
        effects: structuredClone(base.typed_authority.effects),
      },
    });
  }
  const signed = signTypedRuntime(doc) as any;
  const profileDoc = profileDocument(signed) as any;
  profileDoc.device_count = 2;
  profileDoc.seats.push({ object: 'widget-peer', device: 'dut1', ordinal: 1 });
  for (const row of signed.entries.filter((row: { f: string }) => row.f.startsWith('cmd_'))) {
    profileDoc.allowed.push({ object: row.e, method: row.f, parameters: { line: 'device_cli' } });
  }
  const contract = contractOf(signed);
  const parsed = parseProfile(profileDoc, contract, bedsOf());
  assert.ok(parsed.ok, JSON.stringify(parsed));
  return { contract, profile: parsed.profile };
}

test('an unnamed partition with the actor left to the plan selects the declared legacy methods on one device', () => {
  const { contract, profile } = fixture();
  const steps = [selected, { ...selected, method: 'cmd_seg_enable' }, { ...selected, cleanup: true }];
  assert.deepEqual(requiredContext(undefined, recomposition(), [], steps, { profile, contract }), route);
  assert.deepEqual(executionContextGaps(profile, steps, route, { contract }), []);
  assert.equal(isPartitionRoute(route), true);
  assert.equal(validContext(route), false);
  assert.deepEqual(verifiedContext(undefined, route), { execution_context: route });
  assert.deepEqual(verifiedContext(null, route), { execution_context: null });
  assert.equal(requiredContext(route, undefined), null, 'an anonymous route is not an authored concrete context');
  assert.equal(executionContextProof(profile, contract, { ...selected, args: ['widget health interval 60'], keywords: {}, row: 12, assertion: false }), null);
});

test('legacy route does not resolve named, explicit, global, contradictory or incomplete source claims', () => {
  const { contract, profile } = fixture(), options = { contract, profile };
  for (const source of [
    { ...claim, segment: 'named-area' },
    { ...claim, segment: null },
    { ...claim, identity: 'fixed-actor' },
    { ...claim, identity: undefined },
    { ...claim, identity_quote: 'specified role' },
    { ...claim, segment: { named: false, unexpected: true } },
    { ...claim, identity: { from_plan: false } },
    { ...claim, depth: -1 },
    { ...claim, quote: '' },
  ]) assert.equal(requiredContext(undefined, recomposition(source), [], [selected], options), null);
  for (const authored of [null, { segment: 'named-area', identity: 'fixed-actor' }, route]) {
    assert.equal(requiredContext(authored, recomposition(), [], [selected], options), null);
  }
  const parts = { record: { execution_parts: [{ ...claim, atom_id: 'a' }, { ...claim, atom_id: 'b' }] } };
  assert.equal(requiredContext(undefined, parts, [], [selected], options), null);
  const other = { id: 'synthetic-context', object: 'widget-seat', method: 'cmd_seg_config', segment: 'named-area', identity: 'fixed-actor' };
  assert.equal(requiredContext(undefined, recomposition(), [other], [selected], options), null);
  assert.equal(requiredContext(undefined, recomposition(), [], [selected], { profile: { ...profile, execution_contexts: [other] }, contract }), null);
  assert.equal(requiredContext(undefined, recomposition(), [], [selected], { profile: { ...profile, certification: {} as NonNullable<RuntimeProfile['certification']> }, contract }), null);
  assert.equal(requiredContext(undefined, recomposition(), [], [selected], { profile }), null);
});

test('legacy route rejects undeclared methods, cross-device use, engineering, context keywords and cleanup-only selection', () => {
  const { contract, profile } = fixture(), options = { contract, profile };
  const missingAuthority = { ...contract, enabled: contract.enabled.map(entry => entry.object === selected.object && entry.method === selected.method ? { ...entry, authority: null } : entry) };
  const closedProfile = { ...profile, allowed: profile.allowed.filter(call => call.method !== selected.method) };
  assert.equal(requiredContext(undefined, recomposition(), [], [selected], { profile, contract: missingAuthority }), null);
  assert.equal(requiredContext(undefined, recomposition(), [], [selected], { profile: closedProfile, contract }), null);
  for (const steps of [
    [],
    [global],
    [{ ...selected, cleanup: true }],
    [{ ...selected, args: [] }],
    [{ ...selected, keywords: { context: 'undeclared' } }],
  ]) {
    assert.equal(requiredContext(undefined, recomposition(), [], steps, options), null);
    assert.ok(executionContextGaps(profile, steps, route, { contract }).length > 0);
  }
  // When the plan has selected a valid route, other calls must be refused at their actual position.
  // A declared partition method on another seat does not prove a common unnamed partition or actor.
  for (const step of [
    { ...selected, object: 'widget-peer' },
    { ...selected, object: 'widget-peer', cleanup: true },
    { ...selected, method: 'cmd_eng' },
    { ...selected, method: 'custom_seg_config' },
    { ...selected, keywords: { context: 'undeclared' } },
    { ...global, cleanup: true },
  ]) {
    const steps = [selected, step];
    assert.deepEqual(requiredContext(undefined, recomposition(), [], steps, options), route);
    const gap = executionContextGaps(profile, steps, route, { contract }).find(g => g.pointer === '/steps/1/method');
    assert.equal(gap?.verdict, 'fail');
    assert.deepEqual(gap?.requested, { object: step.object, method: step.method });
    assert.deepEqual(gap?.allowed_seats, ['dut0']);
    assert.deepEqual(gap?.allowed_calls?.map(call => call.method).sort(), ['cmd_seg_config', 'cmd_seg_enable']);
  }
  assert.equal(legacyCall(contract, closedProfile, selected), undefined);
});

test('a global device call on that device is allowed only by the existing catalog global-only read rule', () => {
  const { contract, profile } = fixture(), steps = [selected, global];
  const opts = { contract, profile };
  assert.deepEqual(requiredContext(undefined, recomposition(), [], steps, opts), route);
  assert.equal(executionContextGaps(profile, steps, route, { contract }).find(gap => gap.pointer === '/steps/1/method')?.verdict, 'fail');
  assert.deepEqual(executionContextGaps(profile, steps, route, { contract, globalOnlyStepIndexes: new Set([1]) }), []);
  const policy = { ...COMMAND_CATALOG.policy, global_only_prefixes: ['/commands/widget/health'] };
  const run = (step: PlanStep, catalog = { ...COMMAND_CATALOG, policy }) => planCommands(contract, profile, { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [step] }, catalog, route);
  const partition = run(selected), read = run(global);
  assert.ok(partition.problems.some(problem => problem.pointer === '/steps/0/args/0' && problem.verdict === 'fail'));
  assert.deepEqual([...read.globalOnlyStepIndexes], [0]);
  assert.equal(read.problems.length, 0);
  const notReadOnly = run(global, { ...COMMAND_CATALOG, policy: { ...policy, read_only: [] } });
  assert.equal(notReadOnly.globalOnlyStepIndexes.size, 0);
});

test('the legacy partition route preserves existing command level, scope and session-transition prohibitions', () => {
  const { contract, profile } = fixture();
  const slots = { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [selected] };
  const transition = planCommands(contract, profile, slots, { ...COMMAND_CATALOG, policy: { ...COMMAND_CATALOG.policy, session_transition_prefixes: ['/commands/widget/health'] } }, route);
  assert.equal(transition.sessionTransitionProblems.length, 1);
  assert.equal(transition.sessionTransitionProblems[0]?.verdict, 'fail');
  const entries = structuredClone(COMMAND_CATALOG.entries);
  for (const e of entries) for (const s of e.signatures) s.access = { name: 'CLI_LEVEL_CONFIG', declaration: String(s.reference).replace(/\/arguments$/, ''), grammar: 'famx-command-tree@2' };
  const wrongLevel = planCommands(contract, profile, { ...slots, steps: [{ ...selected, method: 'cmd_seg_enable' }] }, { ...COMMAND_CATALOG, entries }, route);
  assert.ok(wrongLevel.problems.some(problem => problem.verdict === 'fail' && problem.pointer === '/steps/0/args/0'));
});
