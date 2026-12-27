import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entry, profileDocument } from '../testing/runtime.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { COMMAND_CATALOG, COMMAND_IDENTITIES, CONTRACT_DOC, bedsOf, contractOf, goodData } from './test-support.ts';
import { catalogFor } from '../testing/command-catalog.ts';
import { generationFixture } from '../testing/workbook.ts';
import { coreModel } from '../testing/workbook-model.ts';
import type { CommandIdentity } from '../../../../contracts/generated/shared-interfaces.ts';
import { parseProfile, type RuntimeProfile } from './profile.ts';
import { validContext } from './execution-context.ts';
import { executionContextGaps, executionContextProof, requiredContext, scopeWithoutCall, verifiedContext } from './managed-sessions.ts';
import { clientOnlyActions, isLegacyGlobalRoute, isPartitionRoute, isRouteParts, legacyCall, legacyGlobalGaps, legacyPartitionGaps, type LegacyGlobalRoute, type PartitionRoute } from './partition-route.ts';
import { saidToBoth } from '../testing/both-readers.ts';
import { readCommandPolicy } from './generated/skills/command-tools/command-check/command-policy.ts';
import { requiredInverses } from './plan-ir.ts';
import { lockedTreeOf } from '../testing/locked-tree.ts';
import { catalog as inverseCatalog } from '../testing/inverse-alternatives.ts';
import { planCommands } from './plan-commands.ts';
import { typedAuthorityGaps, typedAddressUses } from './typed-authority.ts';
import { configuredExpectedSources } from './flat-expected.ts';
import { volumeOrder } from './channels.ts';
import { generateWorkbook } from './generate.ts';
import { readWorkbook } from './workbook.ts';
import type { PlanStep, PlanSlots } from './slots.ts';

const route: PartitionRoute = { segment: { named: false }, identity: { from_plan: true } };
const claim = { ...route, depth: 1, quote: 'synthetic unnamed partition' };
const recomposition = (execution_context: unknown = claim) => ({ record: { execution_context } });
const selected: PlanStep = { object: 'widget-seat', method: 'cmd_seg_config', args: ['widget health interval 60'], keywords: {} };
const global: PlanStep = { ...selected, method: 'cmd_enable' };
const globalRoute: LegacyGlobalRoute = { segment: null, identity: { from_plan: true } };
const globalClaim = { ...globalRoute, depth: 1, quote: 'synthetic global test' };
const globalPath = ['synthetic case', globalClaim.quote];
const sourceAtoms = [{ id: 'a1', kind: 'action', text: 'Set the interval' }];
const globalAction: PlanStep = { ...global, method: 'cmd_config', author_step_refs: ['a1'] };
const engineeringIdentity: CommandIdentity = {
  tree_root: COMMAND_IDENTITIES[0].tree_root, path: '/commands/show/synthetic-state',
  signature: 'src:' + COMMAND_IDENTITIES[0].tree_root + '/xml@1/x/synthetic-state/arguments', parameters: [],
};
const engineeringAction: PlanStep = { ...globalAction, method: 'cmd_eng', args: ['show synthetic-state'] };
const peerGlobal: PlanStep = { ...global, object: 'widget-peer' };
function engineeringCatalog() {
  const catalog = catalogFor([...COMMAND_IDENTITIES, engineeringIdentity], COMMAND_CATALOG.root);
  const command = catalog.entries.find(entry => entry.words.join(' ') === 'show synthetic-state');
  command.signatures[0].access = { name: 'CLI_LEVEL_ENGINEER', declaration: engineeringIdentity.signature.replace(/\/arguments$/, ''), grammar: 'famx-command-tree@2' };
  return catalog;
}

function fixture(engineeringAllowed = false, runtime: Record<string, unknown> = {}) {
  const doc = structuredClone(CONTRACT_DOC) as any;
  Object.assign(doc.runtime, runtime);
  if (engineeringAllowed) doc.effects.effect_0.commands.push(engineeringIdentity);
  const base = doc.entries.find((row: { e: string; f: string }) => row.e === 'widget-seat' && row.f === 'configure');
  for (const [object, methods] of [
    ['widget-seat', ['cmd_config', 'cmd_enable', 'cmd_eng', 'cmd_seg_config', 'cmd_seg_enable']],
    ['widget-peer', ['cmd_config', 'cmd_enable', 'cmd_eng', 'cmd_seg_config', 'cmd_seg_enable']],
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

test('partition and global commands cannot cancel each other when no scope was recorded', () => {
  const { contract, profile } = fixture();
  const slots: PlanSlots = { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [selected, globalAction] };
  const resolved = planCommands(contract, profile, slots, COMMAND_CATALOG, null);
  assert.deepEqual([0, 1].map(i => resolved.byPointer.get(`/steps/${i}/args/0`)?.segmentScope), [true, false]);
  const inverse = requiredInverses(readCommandPolicy(inverseCatalog.policy), lockedTreeOf(inverseCatalog), contract, profile);
  const entries = [selected, globalAction].map(({ object, method }, i) => ({ object, method, ptr: '/steps/' + i, line: i ? 'demo feature off' : 'demo feature on' }));
  assert.equal(inverse(entries).size, 2);
  assert.equal(inverse(entries.map(e => ({ ...e, method: selected.method }))).size, 0);
});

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

test('the cited anonymous global actor selects declared legacy global calls, on each device those of its own', () => {
  const { contract, profile } = fixture();
  const steps = [globalAction, global, peerGlobal, { ...globalAction, cleanup: true }, { ...peerGlobal, cleanup: true }];
  const options = { contract, profile, path: globalPath, sourceAtoms };
  assert.deepEqual(requiredContext(undefined, recomposition(globalClaim), [], steps, options), globalRoute);
  assert.deepEqual(executionContextGaps(profile, steps, globalRoute, options), []);
  assert.equal(isLegacyGlobalRoute(globalRoute), true);
  assert.equal(isPartitionRoute(globalRoute), false);
  assert.equal(validContext(globalRoute), false);
  assert.equal(isLegacyGlobalRoute({ ...globalRoute, quote: globalClaim.quote }), false);
  assert.deepEqual(verifiedContext(undefined, globalRoute), { execution_context: globalRoute });
  assert.deepEqual(verifiedContext(null, globalRoute), { execution_context: null });
  assert.deepEqual(verifiedContext({ segment: null, identity: 'named' }, globalRoute), { execution_context: null });
  assert.equal(executionContextProof(profile, contract, { ...globalAction, row: 12, assertion: false }), null);
});

test('a command of the engineer level is held to the checks of its own step, in the anonymous global scope as in a case without one, and can be the only action of the case', () => {
  const { contract, profile } = fixture(true), catalog = engineeringCatalog(), { author_step_refs: _refs, ...added } = engineeringAction;
  const gaps = (steps: PlanStep[], scope?: LegacyGlobalRoute, rules = contract) => typedAuthorityGaps(rules, profile, { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps }, undefined, catalog, [], undefined, undefined, undefined, scope, sourceAtoms);
  for (const steps of [[engineeringAction], [globalAction, engineeringAction], [globalAction, { ...engineeringAction, object: 'widget-peer' }], [globalAction, added]]) assert.deepEqual(gaps(steps, globalRoute), [], JSON.stringify(steps));
  const source = 'synthetic', sha256 = 'a'.repeat(64);
  for (const [name, rules, change] of [
    ['outside the effects of the method', fixture().contract, {}],
    ['declared as destructive', { ...contract, destructive: { source, sha256, exact: [engineeringIdentity.path], prefixes: [], segments: [] } }, {}],
    ['of a level that the method refuses', { ...contract, refusedAccess: { source, sha256, rows: [{ object: 'widget-seat', method: 'cmd_eng', access: ['CLI_LEVEL_ENGINEER'] }] } }, {}],
    ['no command of the tree', contract, { args: ['show synthetic-nothing'] }],
    ['no command at all', contract, { args: [] }],
    ['with a parameter that the method does not have', contract, { keywords: { context: 'unexpected' } }],
  ] as Array<[string, typeof contract, Partial<PlanStep>]>) {
    const steps = [globalAction, { ...engineeringAction, ...change }], refused = gaps(steps, globalRoute, rules);
    assert.ok(refused.length > 0 && refused.every(gap => /^\/steps\/1(\/|$)/.test(gap.pointer)), `${name}: ${JSON.stringify(refused)}`);
    assert.deepEqual(refused, gaps(steps, undefined, rules), name);
  }
});

test('generation and independent workbook read-back take two devices and a command of the engineer level, and none that the contract does not allow', () => {
  const { contract, profile } = fixture(true), base = generationFixture(), data = goodData();
  data.steps = [globalAction, engineeringAction, peerGlobal, ...data.steps.slice(1)];
  const input = { ...base, contract, profile, slots: data, fields: { ...base.fields, execution_context: globalRoute, source_atoms: sourceAtoms, command_catalog: engineeringCatalog(), command_identities: [...COMMAND_IDENTITIES, engineeringIdentity] } };
  const checked = readWorkbook(coreModel(generateWorkbook(input)), input);
  assert.ok(checked.ok, JSON.stringify(checked));
  assert.equal(checked.execution_contexts, undefined);
  assert.throws(() => generateWorkbook({ ...input, contract: fixture().contract }));
});

test('an anonymous global route requires an exact cited claim and a real author action on the authorized legacy device', () => {
  const { contract, profile } = fixture();
  const options = { contract, profile, path: globalPath, sourceAtoms };
  const check = (source: unknown, steps: PlanStep[] = [globalAction], opts = options, authored: unknown = undefined) =>
    requiredContext(authored, recomposition(source), [], steps, opts);
  for (const source of [
    { ...globalClaim, quote: 'another text' }, { ...globalClaim, depth: 0 },
    { ...globalClaim, quote: '' }, { ...globalClaim, identity: { from_plan: false } },
    { ...globalClaim, identity: { from_plan: true, named: false } },
    { ...globalClaim, identity: 'named' }, { ...globalClaim, identity: undefined },
    { ...globalClaim, identity_quote: globalClaim.quote }, { ...globalClaim, atom_id: 'a1' },
  ]) {
    const result = check(source);
    assert.equal(isLegacyGlobalRoute(result), false, JSON.stringify(source));
  }
  for (const authored of [null, { segment: null, identity: 'named' }, globalRoute]) assert.equal(check(globalClaim, [globalAction], options, authored), null);
  for (const steps of [
    [global], [{ ...globalAction, author_step_refs: ['unknown'] }],
    [{ ...globalAction, author_step_refs: ['a1', 'unknown'] }],
    [{ ...globalAction, cleanup: true }], [{ ...globalAction, method: 'cmd_seg_config' }], [{ ...globalAction, method: 'configure' }],
    [{ ...globalAction, keywords: { context: 'unregistered' } }], [{ ...globalAction, args: [] }],
    [global, { ...globalAction, object: 'widget-host', method: 'shell' }],
  ]) assert.equal(check(globalClaim, steps), null, JSON.stringify(steps));
  assert.equal(requiredContext(undefined, recomposition(globalClaim), [], [globalAction], { contract, profile, sourceAtoms }), null);
  assert.equal(requiredContext(undefined, recomposition(globalClaim), [], [globalAction], { contract, profile, path: globalPath }), null);
  assert.equal(check(globalClaim, [globalAction], { ...options, sourceAtoms: [{ ...sourceAtoms[0], kind: 'expectation' }] }), null);
  const session = { id: 'synthetic-context', object: 'widget-seat', method: 'cmd_config', segment: null, identity: 'actor' };
  assert.equal(requiredContext(undefined, recomposition(globalClaim), [session], [globalAction], options), null);
  for (const changed of [
    { ...profile, execution_contexts: [session] },
    { ...profile, certification: {} as NonNullable<RuntimeProfile['certification']> },
    { ...profile, allowed: profile.allowed.filter(call => call.method !== 'cmd_config') },
  ]) assert.equal(check(globalClaim, [globalAction], { ...options, profile: changed }), null);
  const parts = { record: { execution_parts: [{ ...globalClaim, atom_id: 'a1' }, { ...globalClaim, atom_id: 'a2' }] } };
  assert.deepEqual(requiredContext(undefined, parts, [], [globalAction], options), [{ atom_id: 'a1', ...globalRoute }, { atom_id: 'a2', ...globalRoute }], 'each action with its scope');
});

test('the verified global route independently checks every device call and cleanup without fabricating identity', () => {
  const { contract, profile } = fixture(), opts = { contract, sourceAtoms };
  for (const step of [
    selected, { ...selected, cleanup: true },
    { ...selected, object: 'widget-peer' }, { ...selected, object: 'widget-peer', cleanup: true },
    { ...global, method: 'configure' }, { ...global, method: 'unknown-method' },
  ]) {
    const gap = executionContextGaps(profile, [globalAction, step], globalRoute, opts).find(g => g.pointer === '/steps/1/method');
    assert.equal(gap?.verdict, 'fail', JSON.stringify(step));
    assert.deepEqual(gap?.allowed_calls, ['cmd_config', 'cmd_enable', 'cmd_eng'].map(method => ({ object: step.object, method })));
  }
  assert.equal(executionContextGaps(profile, [globalAction], globalRoute, { contract })[0]?.verdict, 'inconc');
  assert.equal(executionContextGaps(profile, [global], globalRoute, opts)[0]?.verdict, 'inconc');
  const slots = { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [globalAction] };
  const resolved = planCommands(contract, profile, slots, { ...COMMAND_CATALOG, policy: { ...COMMAND_CATALOG.policy, session_transition_prefixes: ['/commands/widget/health'] } }, globalRoute);
  assert.equal(resolved.sessionTransitionProblems[0]?.verdict, 'fail');
  assert.equal(resolved.byPointer.get('/steps/0/args/0')?.segmentScope, false);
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

test('a call in the global session of the device of a partition case is allowed only for a read, and for a command that the product runs in the global session alone', () => {
  const { contract, profile } = fixture(), steps = [selected, global];
  const opts = { contract, profile };
  assert.deepEqual(requiredContext(undefined, recomposition(), [], steps, opts), route);
  assert.equal(executionContextGaps(profile, steps, route, { contract }).find(gap => gap.pointer === '/steps/1/method')?.verdict, 'fail');
  for (const kind of ['globalOnlyStepIndexes', 'globalOnlyChangeIndexes'] as const) {
    const at = (order: PlanStep[], index: number, rule = contract) => executionContextGaps(profile, order, route, { contract: rule, [kind]: new Set([index]) });
    assert.deepEqual(at([global, selected], 0), [], 'before the partition is switched on');
    const [late, ...others] = at(steps, 1);
    assert.deepEqual([late!.pointer, late!.verdict, others.length], ['/steps/1/method', 'fail', 0]); assert.match(late!.message, /它的全局会话只接受第 1 步前面的命令/);
    assert.deepEqual(at(steps, 1, fixture(false, { global_session_after_partition: true }).contract), [], 'an executor that says it logs in again');
  }
  const policy = { ...COMMAND_CATALOG.policy, global_only_prefixes: ['/commands/widget/health'] };
  const run = (step: PlanStep, catalog = { ...COMMAND_CATALOG, policy }) => planCommands(contract, profile, { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [step] }, catalog, route);
  const partition = run(selected), read = run(global);
  assert.ok(partition.problems.some(problem => problem.pointer === '/steps/0/args/0' && problem.verdict === 'fail'));
  assert.deepEqual([...read.globalOnlyStepIndexes], [0]);
  const undeclared = { ...COMMAND_CATALOG, policy: { ...policy, global_only_prefixes: [] } };
  assert.deepEqual([...run(global, undeclared).globalOnlyStepIndexes], [0], 'a read the product does not reserve to the global session');
  assert.equal(read.problems.length, 0);
  const notReadOnly = run(global, { ...COMMAND_CATALOG, policy: { ...policy, read_only: [] } });
  assert.deepEqual([[...notReadOnly.globalOnlyStepIndexes], [...notReadOnly.globalOnlyChangeIndexes]], [[], [0]]);
  const free = run(global, { ...COMMAND_CATALOG, policy: { ...policy, read_only: [], global_only_prefixes: [] } });
  assert.deepEqual([free.globalOnlyStepIndexes.size, free.globalOnlyChangeIndexes.size], [0, 0], 'a change that the partition takes as well');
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

function segmentOnlyCatalog() {
  const catalog = structuredClone(COMMAND_CATALOG);
  const signature = catalog.entries[0].signatures[0];
  signature.access = { name: 'CLI_LEVEL_CONFIG', declaration: String(signature.reference).replace(/\/arguments$/, ''), grammar: 'famx-command-tree@2' };
  return { ...catalog, policy: {
    ...catalog.policy, read_only: [], configuration_access: ['CLI_LEVEL_CONFIG'],
    lexer: { quote_chars: ['"'], backslash_escape: false, unquoted_native_patterns: { U16: { global: '^61$', segment: '^60$' } } },
  } };
}

test('a configuration parsed in its partition cannot bypass cleanup by failing a second global parse', () => {
  const { contract, profile } = fixture();
  const slots: PlanSlots = { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [selected] };
  const catalog = segmentOnlyCatalog();
  const resolved = planCommands(contract, profile, slots, catalog, route);
  assert.deepEqual(resolved.problems, []);
  assert.equal(resolved.identities.length, 1);
  const gaps = typedAuthorityGaps(contract, profile, slots, undefined, catalog, [], undefined, undefined, undefined, route);
  assert.ok(gaps.some(g => g.pointer === '/steps/0/args/0' && g.verdict === 'fail' && g.message.startsWith('产品没有给出配置命令 /commands/widget/health/interval 的撤销命令')), JSON.stringify(gaps));
  assert.ok(configuredExpectedSources(contract, profile, slots, catalog, route).problems.some(g => g.pointer === '/steps/0/args/0'));

  // The cleanup also belongs to the partition. The inverse has the same leading parameter but the global lexer refuses its value.
  const signature = structuredClone(catalog.entries[0].signatures[0]);
  signature.reference = 'src:' + 'a'.repeat(64) + '/xml@1/x/inverse/arguments';
  signature.id = signature.reference;
  const entries = [...catalog.entries, { words: ['no', 'widget', 'health', 'interval'], reference: 'tree:' + catalog.root + '/commands/no/widget/health/interval', signatures: [signature] }];
  const inversePolicy = { ...catalog.policy, inverse_rules: [{ source_prefix: '/commands/widget', inverse_prefix: '/commands/no/widget', leading_parameters: 1 }] };
  const inverseCatalog = { ...catalog, entries, policy: inversePolicy };
  const withInverse = { ...slots, steps: [selected, { ...selected, args: ['no widget health interval 60'], cleanup: true }] };
  const restored = configuredExpectedSources(contract, profile, withInverse, inverseCatalog, route);
  assert.deepEqual(restored.problems, []);
  assert.equal(restored.sources.length, 1);
  const bothModes = { ...inverseCatalog, policy: { ...inversePolicy, lexer: { ...inversePolicy.lexer, unquoted_native_patterns: { U16: { global: '^60$', segment: '^60$' } } } } };
  const wrongScope = { ...withInverse, steps: [selected, { ...withInverse.steps[1], method: 'cmd_config' }] };
  assert.ok(configuredExpectedSources(contract, profile, wrongScope, bothModes, route).problems.length > 0);
  assert.deepEqual(configuredExpectedSources(contract, profile, withInverse, bothModes, route).problems, []);
});

test('the same command text can resolve to different signatures by call position', () => {
  const { contract, profile } = fixture(), catalog = segmentOnlyCatalog();
  const sig = structuredClone(catalog.entries[0].signatures[0]);
  sig.reference = 'src:' + 'b'.repeat(64) + '/xml@1/x/global/arguments';
  sig.id = sig.reference;
  sig.params[0].native_type!.name = 'GlobalNumber';
  catalog.entries[0].signatures.push(sig);
  const lexer = { ...catalog.policy.lexer, unquoted_native_patterns: { ...catalog.policy.lexer.unquoted_native_patterns, GlobalNumber: { global: '^60$', segment: '^61$' } } };
  const parsed = planCommands(contract, profile, { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [selected, { ...selected, method: 'cmd_config' }] }, { ...catalog, policy: { ...catalog.policy, lexer } }, route);
  assert.deepEqual(parsed.problems, []);
  assert.equal(parsed.identities.length, 2);
  assert.deepEqual([...parsed.byPointer.entries()].map(([pointer, row]) => [pointer, row.identity.signature, row.segmentScope]), [
    ['/steps/0/args/0', catalog.entries[0].signatures[0].reference, true],
    ['/steps/1/args/0', sig.reference, false],
  ]);
});

test('typed address use and workbook ordering use the partition command that the catalog parsed', () => {
  const { contract, profile } = fixture();
  const catalog = segmentOnlyCatalog();
  const addr = '192.0.2.77';
  const signature = { ...structuredClone(catalog.entries[0].signatures[0]), params: [{ name: 'address', type: 'ipv4' as const, native_type: { name: 'IPADDR', declaration: 'src:' + 'c'.repeat(64) + '/xml@1/x/addr', grammar: 'famx-command-tree@2' } }] };
  const addressCatalog = {
    ...catalog, entries: [{ words: ['widget', 'health', 'address'], reference: 'tree:' + catalog.root + '/commands/widget/health/address', signatures: [signature] }],
    policy: { ...catalog.policy, lexer: { ...catalog.policy.lexer, unquoted_native_patterns: { IPADDR: { global: '^192\\.0\\.2\\.78$', segment: '^192\\.0\\.2\\.77$' } } } },
  };
  const slots: PlanSlots = { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [{ ...selected, args: ['widget health address ' + addr] }] };
  assert.deepEqual(planCommands(contract, profile, slots, addressCatalog, route).problems, []);
  assert.deepEqual(typedAddressUses(contract, profile, slots, addressCatalog, route).map(use => [use.value, use.pointer]), [[addr, '/data/steps/0/args/0/command_parameters/0']]);

  const channelPolicy = {
    ...catalog.policy,
    persistence_channels: [{ id: 'synthetic_tail', source: 'src:' + 'd'.repeat(64), commands: [{ prefix: '/commands/widget/health/interval' }] }],
  };
  const scoped = { slots: { ...slots, steps: [selected] }, fields: { autoid: 'partition', execution_context: route, command_catalog: { ...catalog, policy: channelPolicy } }, contract, profile };
  const ordinary = { slots: { ...slots, steps: [{ ...selected, method: 'cmd_config', args: ['widget health interval 61'] }] }, fields: { autoid: 'ordinary', command_catalog: catalog }, contract, profile };
  assert.deepEqual(volumeOrder([scoped, ordinary]).ordered.map(row => row.fields.autoid), ['ordinary', 'partition']);
});

test('what a legacy route refuses is said to both readers, and the English one names the other step by its pointer', () => {
  const { contract, profile } = fixture();
  const foreign: PlanStep = { ...global, object: 'widget-peer' };
  const names = (...methods: string[]) => methods.map(method => `widget-seat.${method}`);
  const cases = [
    { gaps: legacyGlobalGaps(contract, profile, [globalAction, selected], sourceAtoms), said: '收到 widget-seat.cmd_seg_config；widget-seat 登记过的全局方法是 ', head: 'Received widget-seat.cmd_seg_config. The registered global methods of widget-seat are ', methods: names('cmd_config', 'cmd_enable', 'cmd_eng') },
    { gaps: legacyPartitionGaps(contract, profile, [selected, global]), said: '收到 widget-seat.cmd_enable；选定的设备 dut0 上，在这个分区里操作，登记过的方法是 ', head: 'Received widget-seat.cmd_enable. The registered methods for the unnamed partition on selected device dut0 are ', methods: names('cmd_seg_config', 'cmd_seg_enable') },
    { gaps: legacyPartitionGaps(contract, profile, [selected, foreign], new Set([1])), said: '收到 widget-peer.cmd_enable；选定的设备 dut0 上，在全局会话里执行这条命令，登记过的方法是 ', head: 'Received widget-peer.cmd_enable. The registered methods for this command in the global session on selected device dut0 are ', methods: names('cmd_config', 'cmd_enable', 'cmd_eng') },
  ];
  for (const { gaps, said, head, methods } of cases) {
    saidToBoth(gaps, [`${said}${methods.join('、')}`]);
    assert.equal(gaps[0]!.english, `${head}${methods.join(', ')}.`);
  }
  const host: PlanStep = { object: 'widget-host', method: 'shell', args: ['echo x'], keywords: {} };
  for (const [origin, at] of [[undefined, '/steps/1'], ['/blocks/4/call', '/blocks/4/call']] as const) {
    const [late, ...rest] = legacyPartitionGaps(contract, profile, [host, { ...selected, ...(origin ? { origin } : {}) }, global], new Set([2]));
    assert.deepEqual(rest, []);
    saidToBoth([late!], ['widget-seat.cmd_enable 用全局会话，排在分区的第一条命令（第 2 步）后面。这个执行器切换到分区时会断开全局会话，再登录一次，并把用例记成失败，所以它的全局会话只接受第 2 步前面的命令']);
    assert.ok(late!.english!.includes(`the first command of the partition (${at}).`) && late!.english!.endsWith(`only in front of ${at}.`), late!.english);
  }
});

test('generation and independent workbook read-back take a case whose actions run in different scopes, and none with a call in the wrong one', () => {
  const { contract, profile } = fixture(false, { global_session_after_partition: true }), base = generationFixture(), data = goodData();
  const parts = [{ atom_id: 'a1', ...globalRoute }, { atom_id: 'a2', ...route }], atoms = [...sourceAtoms, { id: 'a2', kind: 'action', text: 'Work in it' }];
  const input = (then: string, scope: unknown = parts) => ({ ...base, contract, profile, slots: { ...data, steps: [globalAction, { ...selected, method: then, author_step_refs: ['a2'] }, ...data.steps.slice(1)] }, fields: { ...base.fields, execution_context: scope as typeof parts, source_atoms: atoms, command_catalog: COMMAND_CATALOG, command_identities: COMMAND_IDENTITIES } });
  const good = input('cmd_seg_config'), checked = readWorkbook(coreModel(generateWorkbook(good)), good);
  assert.ok(checked.ok, JSON.stringify(checked)); assert.equal(checked.execution_contexts, undefined);
  assert.deepEqual(checked.executions.filter(row => row.object === 'widget-seat' && !row.assertion).slice(0, 2).map(row => row.method), ['cmd_config', 'cmd_seg_config']);
  // Without its action the global session has work that nobody asked for there, and the partition has none.
  assert.throws(() => generateWorkbook({ ...good, slots: { ...good.slots, steps: [{ ...globalAction, method: 'cmd_seg_config' }, ...good.slots.steps.slice(1)] } }));
});

// Case 19 of one mind map sets up a partition in the global session and works in it from then on. Its record says so for each action, and no plan of it could pass: it was read for managed sessions alone, and the environment has none (2026-12-26).
test('a case whose actions run in different scopes holds each device call to the scope of the actions that it carries out', () => {
  const { contract, profile } = fixture(false, { global_session_after_partition: true }), path = ['synthetic case', claim.quote], atoms = ['a1', 'a2', 'a3'].map(id => ({ id, kind: 'action', text: id }));
  const parts = [{ ...globalRoute, atom_id: 'a1' }, { ...route, atom_id: 'a2' }, { ...route, atom_id: 'a3' }], source = (rows: object[] = parts) => ({ record: { execution_parts: rows.map(row => ({ ...row, depth: 1, quote: claim.quote })) } });
  const options = { contract, profile, path, sourceAtoms: atoms }, of = (rows?: object[], more: object = {}) => requiredContext(undefined, source(rows), [], [], { ...options, ...more });
  assert.deepEqual(of(), parts); assert.ok(isRouteParts(of()));
  assert.deepEqual(verifiedContext(undefined, parts), { execution_context: parts });
  assert.deepEqual(verifiedContext(parts, parts), { execution_context: null }, 'the author writes no such scope');
  // What the program cannot place on such an executor stays unsettled: a name, a quote that is not on the path, a part that is there twice, an environment with managed sessions.
  for (const rows of [[parts[0]!, { ...parts[1]!, segment: 'named-area' }], [parts[0]!, { ...parts[1]!, identity: 'fixed-actor' }], [parts[0]!, parts[0]!], [parts[1]!]]) assert.equal(of(rows), null, JSON.stringify(rows));
  assert.equal(of(undefined, { path: ['synthetic case', 'another'] }), null);
  const session = { id: 'synthetic-context', object: 'widget-seat', method: 'cmd_config', segment: null, identity: 'actor' };
  assert.equal(of(undefined, { profile: { ...profile, execution_contexts: [session] } }), null);

  const step = (method: string, refs: string[] = [], more: Partial<PlanStep> = {}): PlanStep => ({ object: 'widget-seat', method, args: ['widget health interval 60'], keywords: {}, author_step_refs: refs, ...more });
  const build = step('cmd_config', ['a1']), inside = step('cmd_seg_config', ['a2']), host: PlanStep = { object: 'widget-host', method: 'shell', args: ['echo x'], keywords: {}, author_step_refs: ['a3'] };
  const gaps = (steps: PlanStep[], more: object = {}, rows = parts) => executionContextGaps(profile, steps, rows, { contract, sourceAtoms: atoms, ...more }), at = (steps: PlanStep[], more?: object) => gaps(steps, more).map(gap => [gap.pointer, gap.verdict]);
  // The third action has no command of a device: a client carries it out. A step of two actions may be in the scope of either, and one of none in any scope of the case.
  for (const steps of [[build, inside, host], [build, step('cmd_seg_config', ['a1', 'a2']), host], [build, step('cmd_enable'), inside, step('cmd_seg_enable'), step('cmd_config', ['a1'], { cleanup: true }), step('cmd_seg_config', [], { cleanup: true })], [{ ...build, object: 'widget-peer' }, build, inside]]) assert.deepEqual(at(steps), [], JSON.stringify(steps.map(({ method }) => method)));
  // A read of the second action may stand in the global session, and so may a command that the product runs there alone.
  assert.deepEqual([at([build, inside, step('cmd_enable', ['a2'])]), at([build, inside, step('cmd_enable', ['a2'])], { globalOnlyStepIndexes: new Set([2]) }), at([build, inside, step('cmd_config', ['a2'])], { globalOnlyChangeIndexes: new Set([2]) })], [[['/steps/2/method', 'fail']], [], []]);
  const seat = (...methods: string[]) => methods.map(method => `widget-seat.${method}`), segs = seat('cmd_seg_config', 'cmd_seg_enable'), globals = seat('cmd_config', 'cmd_enable', 'cmd_eng');
  for (const [steps, said, english] of [
    [[build, step('cmd_config', ['a2'])], `收到 widget-seat.cmd_config，它对应作者的动作 a2，在分区里做；登记过的分区方法是 ${segs.join('、')}`, `Received widget-seat.cmd_config, and it carries out the action(s) a2 of the author, which run in a partition. The registered partition methods are ${segs.join(', ')}.`],
    [[step('cmd_seg_config', ['a1']), inside], `收到 widget-seat.cmd_seg_config，它对应作者的动作 a1，在全局里做；登记过的全局方法是 ${globals.join('、')}`, `Received widget-seat.cmd_seg_config, and it carries out the action(s) a1 of the author, which run in the global session. The registered global methods are ${globals.join(', ')}.`],
    [[step('cmd_seg_config', ['a1', 'a2'])], `作者的动作 a1 在全局里做，对应它的设备命令没有一条用全局方法（${globals.join('、')}）`, `The action a1 of the author runs in the global session, and none of the device commands that carry it out uses a global method (${globals.join(', ')}).`],
    [[build, inside, { ...inside, object: 'widget-peer' }], `收到 widget-peer.cmd_seg_config，没有名字的分区在第一条分区命令的设备 dut0 上；登记过的分区方法是 ${segs.join('、')}`, `Received widget-peer.cmd_seg_config, and a partition without a name is the one on the device of its first command, dut0. The registered partition methods are ${segs.join(', ')}.`],
    // Without a command in the partition each step that sets something up outside it says for which global action it does so. Named by the client alone, the work of a2 had missed the partition, and the plan passed.
    [[build, step('cmd_config'), step('cmd_enable'), { ...host, author_step_refs: ['a2', 'a3'] }], '作者的动作 a2、a3 在分区里做，自动化用例里没有一条设备命令用分区方法。这时在全局里配置设备的每一步都要写明它做的是哪个全局动作，没有写的是第 2 步', 'The action(s) a2, a3 of the author run in a partition, and no device command of the plan uses a partition method. Each step that sets something up on the device outside the partition then names the action that it carries out in the global session, and /steps/1 names no action of the global session.'],
    // An action of the partition before what the author does ahead of it. A look in the global session sets nothing up.
    [[step('cmd_enable', ['a1']), inside, build], 'widget-seat.cmd_seg_config 对应分区里的动作 a2，排在作者的动作 a1 前面；a1 在全局里做，作者把它写在分区里的动作前面，自动化用例里它在 dut0 上的第一条配置命令是第 3 步', 'widget-seat.cmd_seg_config carries out the action(s) a2 in the partition and stands ahead of the action a1 of the author, which runs in the global session and which the author has ahead of the actions in the partition. Its first configuring command on dut0 in the plan is /steps/2.'],
    // On the device of the partition: what the action does on another one comes too soon to set anything up here.
    [[{ ...build, object: 'widget-peer' }, inside, build], 'widget-seat.cmd_seg_config 对应分区里的动作 a2，排在作者的动作 a1 前面；a1 在全局里做，作者把它写在分区里的动作前面，自动化用例里它在 dut0 上的第一条配置命令是第 3 步', 'widget-seat.cmd_seg_config carries out the action(s) a2 in the partition and stands ahead of the action a1 of the author, which runs in the global session and which the author has ahead of the actions in the partition. Its first configuring command on dut0 in the plan is /steps/2.'],
    // What sends the writer on names a method that the next check takes: a partition is on one device, and a method of neither kind may be meant for either.
    [[build, inside, { ...step('cmd_config', ['a2']), object: 'widget-peer' }], `收到 widget-peer.cmd_config，它对应作者的动作 a2，在分区里做；登记过的分区方法是 ${segs.join('、')}`, `Received widget-peer.cmd_config, and it carries out the action(s) a2 of the author, which run in a partition. The registered partition methods are ${segs.join(', ')}.`],
    [[build, inside, step('configure')], `收到 widget-seat.configure，它不是登记过的全局方法，也不是分区方法；登记过的全局方法是 ${globals.join('、')}，分区方法是 ${segs.join('、')}`, `Received widget-seat.configure, which is neither a registered global method nor one of a partition. The registered global methods are ${globals.join(', ')}, and those of the partition are ${segs.join(', ')}.`],
  ] as Array<[PlanStep[], string, string]>) {
    const found = gaps(steps, { globalOnlyStepIndexes: new Set(steps.flatMap(({ method }, index) => (method === 'cmd_enable' ? [index] : []))) });
    saidToBoth(found, [said]); assert.deepEqual(found.map(gap => [gap.verdict, gap.english]), [['fail', english]]);
  }
  // What prepares the case or only looks may be in the partition first, also where the look names its action: the program knows of no action that has to come before it.
  assert.deepEqual([at([step('cmd_seg_config'), build, inside]), at([step('cmd_seg_enable'), build, inside]), at([step('cmd_seg_enable', ['a2']), build, inside], { globalOnlyStepIndexes: new Set([0]) })], [[], [], []]);
  // Where a client alone does what the author has in the partition, the plan needs no command there, and the check can name what it does.
  assert.deepEqual(at([build, host]), []);
  const byClient = (steps: PlanStep[]) => clientOnlyActions(contract, profile, steps, parts);
  assert.deepEqual([byClient([build, host]), byClient([build, step('cmd_enable', ['a2']), host]), byClient([build, inside, host])], [['a2', 'a3'], ['a3'], []]);
  // A call on the device that is no command line is work on it too: a certificate imported for a2 was the only thing that named it.
  const importing = { ...profile, allowed: [...profile.allowed, { object: 'widget-seat', method: 'import_file', parameters: { path: 'ssl_material' } }, { object: 'widget-seat', method: 'look', parameters: { command: 'device_readonly_shell' } }, { object: 'widget-seat', method: 'cell', parameters: { source: 'cell_source', column: 'literal' } }] } as unknown as typeof profile;
  const work = (method: string, refs: string[]) => executionContextGaps(importing, [build, step(method, refs), { ...host, author_step_refs: ['a3'] }], parts, { contract, sourceAtoms: atoms }).map(gap => gap.english), none1 = 'The action(s) a2, a3 of the author run in a partition, and no device command of the plan uses a partition method. Each step that sets something up on the device outside the partition then names the action that it carries out in the global session, and /steps/1 names no action of the global session.';
  assert.deepEqual([['a2'], [], ['a1'], ['a1', 'a2']].map(refs => work('import_file', refs)), [[none1], [none1], [], []]);
  // A look through the shell of the device sets nothing up there, and a cell out of an earlier output is not even sent to it.
  for (const method of ['look', 'cell']) for (const refs of [['a2'], [], ['a2', 'a3']]) assert.deepEqual(work(method, refs), [], `${method} ${refs}`);
  assert.deepEqual(['import_file', 'look', 'cell'].map(method => clientOnlyActions(contract, importing, [build, step(method, ['a1', 'a2']), host], parts)), [['a3'], ['a3'], ['a2', 'a3']]);
  // As the task says: a line that only reads, or that the product runs in the global session alone, is taken for an action of the partition, also as the only one, and one without an action is no work of the partition either.
  for (const method of ['cmd_enable', 'cmd_config']) for (const refs of [['a2'], []]) assert.deepEqual(at([build, step(method, refs), host], { [method === 'cmd_enable' ? 'globalOnlyStepIndexes' : 'globalOnlyChangeIndexes']: new Set([1]) }), [], `${method} ${refs}`);
  // On the other device nothing of the partition can be used: a look there, and what the product runs in the global session alone, may name an action of the partition too.
  const peer = (method: string) => ({ ...step(method, ['a2']), object: 'widget-peer' });
  assert.deepEqual([at([build, inside, peer('cmd_enable')], { globalOnlyStepIndexes: new Set([2]) }), at([build, inside, peer('cmd_config')], { globalOnlyChangeIndexes: new Set([2]) }), at([build, inside, peer('cmd_config')])], [[], [], [['/steps/2/method', 'fail']]]);
  // An action of the partition may have a look in the global session as its only command of a device.
  assert.deepEqual(at([build, step('cmd_seg_config'), step('cmd_enable', ['a2'])], { globalOnlyStepIndexes: new Set([2]) }), []);
  // A partition call that does not bind says so by a refusal of its own, and is on a device all the same.
  assert.deepEqual(at([build, { ...inside, args: ['widget health interval 60', 'more'] }]), []);
  // An action that the author has behind those of the partition may come behind them.
  assert.deepEqual(gaps([step('cmd_seg_config', ['a1']), step('cmd_config', ['a2'])], {}, [{ ...route, atom_id: 'a1' }, { ...globalRoute, atom_id: 'a2' }]), []);
  // An older executor loses the global session with the first command of the partition.
  const older = fixture();
  assert.deepEqual(executionContextGaps(older.profile, [build, inside, step('cmd_config', [], { cleanup: true })], parts, { contract: older.contract, sourceAtoms: atoms }).map(gap => gap.pointer), ['/steps/2/method']);
  // Without the methods of a partition no plan can pass, and that is no fault of its writer.
  const none = { ...profile, allowed: profile.allowed.filter(call => !call.method.startsWith('cmd_seg_')) }, lacking = executionContextGaps(none, [build, inside], parts, { contract, sourceAtoms: atoms });
  saidToBoth(lacking, ['作者的动作 a2、a3 在分区里做，测试环境配置没有登记分区方法（cmd_seg_config、cmd_seg_enable），也没有登记受管会话']);
  assert.deepEqual(lacking.map(gap => [gap.pointer, gap.verdict]), [['/execution_contexts', 'inconc']]);
  const record = source().record;
  assert.deepEqual([scopeWithoutCall(record, contract, profile), scopeWithoutCall(record, contract, none), scopeWithoutCall({ execution_context: claim }, contract, profile), scopeWithoutCall({ execution_context: claim }, contract, none), scopeWithoutCall({ execution_context: { ...claim, segment: 'named-area' } }, contract, profile), scopeWithoutCall({}, contract, none)], [false, true, false, true, true, false]);

  const slots: PlanSlots = { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [build, inside] }, policy = { ...COMMAND_CATALOG.policy, session_transition_prefixes: ['/commands/widget/health'] };
  const resolved = planCommands(contract, profile, slots, { ...COMMAND_CATALOG, policy }, parts);
  assert.deepEqual([0, 1].map(i => resolved.byPointer.get(`/steps/${i}/args/0`)?.segmentScope), [false, true]);
  assert.equal(new Set([0, 1].map(i => resolved.byPointer.get(`/steps/${i}/args/0`)?.scopeKey)).size, 2, 'an undo in the one takes nothing back in the other');
  assert.deepEqual(resolved.sessionTransitionProblems.map(({ message }) => /(全局|分区)方法/.exec(message)?.[1]), ['全局', '分区']);
});
