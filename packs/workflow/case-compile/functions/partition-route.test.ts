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
import { executionContextGaps, executionContextProof, requiredContext, verifiedContext } from './managed-sessions.ts';
import { isLegacyGlobalRoute, isPartitionRoute, legacyCall, legacyGlobalGaps, legacyPartitionGaps, type LegacyGlobalRoute, type PartitionRoute } from './partition-route.ts';
import { saidToBoth } from '../testing/both-readers.ts';
import { planCommands } from './plan-commands.ts';
import { typedAuthorityGaps, typedAddressUses } from './typed-authority.ts';
import type { UndoOfPlan } from './command-obligations.ts';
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

test('an independently authorized engineering read can accompany a verified global action, on the same device and on another one', () => {
  const { contract, profile } = fixture(true), catalog = engineeringCatalog();
  for (const object of ['widget-seat', 'widget-peer']) {
    const slots: PlanSlots = { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [globalAction, { ...engineeringAction, object }] };
    assert.deepEqual(typedAuthorityGaps(contract, profile, slots, undefined, catalog, [], undefined, undefined, undefined, globalRoute, sourceAtoms), [], object);
    assert.deepEqual(typedAuthorityGaps(contract, profile, slots, undefined, { ...catalog, complete: false }, [], undefined, undefined, undefined, globalRoute, sourceAtoms), [], object);
  }
});

test('a problem elsewhere in the plan does not refuse an authorized engineering read', () => {
  const { contract, profile } = fixture(true), catalog = engineeringCatalog();
  const check = (steps: PlanStep[]) => typedAuthorityGaps(contract, profile, { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps }, undefined, catalog, [], undefined, undefined, undefined, globalRoute, sourceAtoms);
  const elsewhere = check([globalAction, engineeringAction, { ...globalAction, keywords: { unknown: 'value' } }]);
  assert.ok(elsewhere.length > 0);
  assert.deepEqual(elsewhere.filter(gap => gap.pointer.startsWith('/steps/1')), []);
  const unknown = check([globalAction, engineeringAction, { ...globalAction, args: ['no such command'] }]);
  assert.ok(unknown.some(gap => gap.pointer.startsWith('/steps/2')), 'a command the tree does not know');
  assert.deepEqual(unknown.filter(gap => gap.pointer.startsWith('/steps/1')), []);
  const own = check([globalAction, { ...engineeringAction, keywords: { unknown: 'value' } }]);
  assert.ok(own.some(gap => gap.pointer === '/steps/1/method'), JSON.stringify(own));
});

test('auxiliary engineering reads need the exact authorized signature and policy, and name no action that is not the author\'s', () => {
  const { contract, profile } = fixture(true), catalog = engineeringCatalog();
  const base: PlanSlots = { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [globalAction, engineeringAction] };
  const denies = (name: string, options: { contract?: typeof contract; profile?: RuntimeProfile; catalog?: unknown; steps?: PlanStep[]; context?: LegacyGlobalRoute | PartitionRoute } = {}) => {
    const gaps = typedAuthorityGaps(options.contract ?? contract, options.profile ?? profile, { ...base, steps: options.steps ?? base.steps }, undefined, options.catalog ?? catalog, [], undefined, undefined, undefined, options.context ?? globalRoute, sourceAtoms);
    assert.ok(gaps.some(gap => gap.document === 'profile' && (gap.pointer === '/steps/1/method' || gap.pointer === '/execution_contexts')), name + ': ' + JSON.stringify(gaps));
  };
  denies('same text without read-only authority', { catalog: { ...catalog, policy: { ...catalog.policy, read_only: ['/commands/widget'] } } });
  denies('unknown command coverage', { catalog: { ...catalog, complete: false, covered_lines: [String(globalAction.args[0])] } });
  denies('missing complete signature in selected catalog', { catalog: { ...catalog, complete: false, entries: catalog.entries.filter(entry => entry.words.join(' ') !== 'show synthetic-state') } });
  const signature = (value: ReturnType<typeof engineeringCatalog>) => value.entries.find(entry => entry.words.join(' ') === 'show synthetic-state').signatures[0];
  const wrongLevel = engineeringCatalog(); signature(wrongLevel).access.name = 'CLI_LEVEL_CONFIG';
  denies('same text with wrong signature level', { catalog: wrongLevel });
  const unknownLevel = engineeringCatalog(); delete signature(unknownLevel).access;
  denies('same text with no access declaration', { catalog: unknownLevel });
  const ambiguous = engineeringCatalog(), command = ambiguous.entries.find(entry => entry.words.join(' ') === 'show synthetic-state');
  const other = structuredClone(signature(ambiguous)); other.reference = other.id = engineeringIdentity.signature + '-other'; other.access.name = 'CLI_LEVEL_CONFIG';
  command.signatures.push(other);
  denies('same text with two signatures open to different levels', { catalog: ambiguous });
  const conflict = engineeringCatalog(), duplicate = structuredClone(signature(conflict)); duplicate.access.name = 'CLI_LEVEL_CONFIG';
  conflict.entries.find(entry => entry.words.join(' ') === 'show synthetic-state').signatures.push(duplicate);
  denies('same signature with conflicting levels', { catalog: conflict });
  denies('declared session transition', { catalog: { ...catalog, policy: { ...catalog.policy, session_transition_prefixes: ['/commands/show'] } } });
  denies('destructive path', { contract: { ...contract, destructive: { source: 'synthetic', sha256: 'a'.repeat(64), exact: [engineeringIdentity.path], prefixes: [], segments: [] } } });
  denies('explicit access refusal', { contract: { ...contract, refusedAccess: { source: 'synthetic', sha256: 'a'.repeat(64), rows: [{ object: 'widget-seat', method: 'cmd_eng', access: ['CLI_LEVEL_ENGINEER'] }] } } });
  denies('no exact command effect', { contract: fixture().contract });
  denies('method absent from contract', { contract: { ...contract, enabled: contract.enabled.filter(entry => entry.method !== 'cmd_eng') } });
  denies('method not open in profile', { profile: { ...profile, allowed: profile.allowed.filter(call => call.method !== 'cmd_eng') } });
  for (const step of [
    { ...engineeringAction, cleanup: true },
    { ...engineeringAction, keywords: { context: 'unknown' } },
    { ...engineeringAction, author_step_refs: ['a1', 'unknown'] }, { ...engineeringAction, args: ['show synthetic-state', 'extra'] },
  ]) denies(JSON.stringify(step), { steps: [globalAction, step] });
  for (const added of [{ ...engineeringAction, author_step_refs: [] }, (({ author_step_refs: _refs, ...rest }) => rest)(engineeringAction as PlanStep)]) assert.deepEqual(typedAuthorityGaps(contract, profile, { ...base, steps: [globalAction, added] }, undefined, catalog, [], undefined, undefined, undefined, globalRoute, sourceAtoms).filter(gap => gap.pointer === '/steps/1/method'), [], 'a read the writer added carries out no action of the author');
  denies('engineering cannot select a global actor', { steps: [engineeringAction] });
  denies('an unrelated ordinary call cannot select the actor', { steps: [{ ...globalAction, author_step_refs: [] }, engineeringAction] });
  denies('engineering does not become an unnamed partition exception', { context: route, steps: [selected, engineeringAction] });
});

test('generation and independent workbook read-back take two devices and recompute an auxiliary engineering read from the locked recipe', () => {
  const { contract, profile } = fixture(true), catalog = engineeringCatalog();
  const base = generationFixture();
  const data = goodData();
  data.steps = [globalAction, engineeringAction, peerGlobal, ...data.steps.slice(1)];
  const input = { ...base, contract, profile, slots: data, fields: { ...base.fields, execution_context: globalRoute, source_atoms: sourceAtoms, command_catalog: catalog, command_identities: [...COMMAND_IDENTITIES, engineeringIdentity] } };
  const bytes = generateWorkbook(input), model = coreModel(bytes);
  const checked = readWorkbook(model, input);
  assert.ok(checked.ok, JSON.stringify(checked));
  assert.equal(checked.execution_contexts, undefined);
  const plain = { ...input, slots: { ...data, steps: data.steps.filter(step => step !== engineeringAction) } };
  assert.ok(readWorkbook(coreModel(generateWorkbook(plain)), plain).ok, 'two devices without an engineering read, which are checked by themselves');
  for (const changed of [
    { ...input, contract: fixture().contract },
    { ...input, fields: { ...input.fields, command_catalog: { ...catalog, policy: { ...catalog.policy, read_only: ['/commands/widget'] } } } },
    { ...input, slots: { ...data, steps: [globalAction, { ...engineeringAction, author_step_refs: [] }, ...data.steps.slice(2)] } },
  ]) {
    assert.throws(() => generateWorkbook(changed));
    assert.equal(readWorkbook(model, changed).ok, false);
  }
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
    [{ ...globalAction, cleanup: true }], [{ ...globalAction, method: 'cmd_eng' }],
    [{ ...globalAction, method: 'cmd_seg_config' }], [{ ...globalAction, method: 'configure' }],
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
  assert.equal(requiredContext(undefined, parts, [], [globalAction], options), null);
});

test('the verified global route independently checks every device call and cleanup without fabricating identity', () => {
  const { contract, profile } = fixture(), opts = { contract, sourceAtoms };
  for (const step of [
    selected, { ...selected, cleanup: true },
    { ...selected, object: 'widget-peer' }, { ...selected, object: 'widget-peer', cleanup: true },
    { ...peerGlobal, method: 'cmd_eng' }, { ...global, method: 'cmd_eng' }, { ...global, method: 'configure' },
    { ...global, keywords: { context: 'unexpected' } }, { ...global, args: [] },
    { ...global, method: 'unknown-method' },
  ]) {
    const gap = executionContextGaps(profile, [globalAction, step], globalRoute, opts).find(g => g.pointer === '/steps/1/method');
    assert.equal(gap?.verdict, 'fail', JSON.stringify(step));
    assert.deepEqual(gap?.allowed_calls, ['cmd_config', 'cmd_enable'].map(method => ({ object: step.object, method })));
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
  // The product gives no undo command for it here, which the check has to see and to say.
  const left: UndoOfPlan[] = [];
  assert.deepEqual(typedAuthorityGaps(contract, profile, slots, undefined, catalog, [], undefined, undefined, undefined, route, undefined, left), []);
  assert.deepEqual(left.map(row => [row.pointer, row.undo, row.object_of, row.in_partition]), [['/steps/0/args/0', undefined, undefined, true]], 'it goes with the partition');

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
    { gaps: legacyGlobalGaps(contract, profile, [globalAction, selected], sourceAtoms), said: '收到 widget-seat.cmd_seg_config；widget-seat 登记过的全局方法是 ', head: 'Received widget-seat.cmd_seg_config. The registered global methods of widget-seat are ', methods: names('cmd_config', 'cmd_enable') },
    { gaps: legacyPartitionGaps(contract, profile, [selected, global]), said: '收到 widget-seat.cmd_enable；选定的设备 dut0 上，在这个分区里操作，登记过的方法是 ', head: 'Received widget-seat.cmd_enable. The registered methods for the unnamed partition on selected device dut0 are ', methods: names('cmd_seg_config', 'cmd_seg_enable') },
    { gaps: legacyPartitionGaps(contract, profile, [selected, foreign], new Set([1])), said: '收到 widget-peer.cmd_enable；选定的设备 dut0 上，在全局会话里执行这条命令，登记过的方法是 ', head: 'Received widget-peer.cmd_enable. The registered methods for this command in the global session on selected device dut0 are ', methods: names('cmd_config', 'cmd_enable') },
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
