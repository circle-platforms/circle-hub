import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { assertEnglish } from '../testing/english.ts';
import { BLOCK_ROOT, cellFixture, EXPECTED, EXPECTED_REF, fixture } from '../testing/blocks.ts';
import { caseGroup, frozenLeases, frozenRun, writeDownload } from '../testing/frozen-run.ts';
import { hubSide } from '../testing/hub-side.ts';
import { lockedTreeOf, treeLines, type FlatCatalog } from '../testing/locked-tree.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { templateDocument } from '../testing/template.ts';
import { coreModel } from '../testing/workbook-model.ts';
import { fidelityBrief } from '../functions/fidelity.ts';
import { SELECTION_LIMIT } from '../functions/generated/skills/command-tools/command-check/catalog-selection.ts';
import { generateWorkbook, type GenerationInput } from '../functions/generate.ts';
import type { LeaseRow } from '../functions/bed.ts';
import { checksOfRun, lowerPlanIrRecord } from '../functions/plan-ir.ts';
import { parseManifest } from '../functions/manifest.ts';
import { parseProfile } from '../functions/profile.ts';
import { parseRuntimeContract } from '../functions/runtime-contract.ts';
import { readSlots, type PlanSlots } from '../functions/slots.ts';
import { planDataOf } from '../functions/subject.ts';
import { readWorkbook } from '../functions/workbook.ts';
import { loadRunStructuredContext } from './authoring-brief.ts';
import { checkPlanObject } from './check-plan.ts';
import { main as contractLookup } from './contract-lookup.ts';
import { main as commandLookup } from '../../../skill/command-tools/tools/cmd-lookup.ts';

// The self-check takes a draft as the lowering, the Hub and the executor read it: what one of them drops or refuses is told here, at its place.
const LOCATOR = { reference: EXPECTED_REF };
function world(change: (contract: Record<string, any>) => void = () => {}, opened: (method: string) => boolean = () => true, more: Record<string, unknown> = {}, f: Pick<ReturnType<typeof fixture>, 'fields' | 'catalog'> & { contractDoc: unknown; profileDoc: unknown; inventory: unknown } = fixture(), held: LeaseRow[] = []) {
  const doc = structuredClone(f.contractDoc) as Record<string, any>, profileDoc = structuredClone(f.profileDoc) as Record<string, any>;
  change(doc);
  const contractDoc = signTypedRuntime(doc as never), contract = parseRuntimeContract(contractDoc), beds = parseManifest(f.inventory);
  assert.ok(contract.ok && beds.ok, JSON.stringify(contract));
  profileDoc.allowed = profileDoc.allowed.filter((row: { method: string }) => opened(row.method));
  profileDoc.workbook.template = templateDocument(profileDoc.workbook, contract.contract.runtimeVersion, contract.contract.pinned.identity);
  const profile = parseProfile(profileDoc, contract.contract, beds.beds);
  assert.ok(profile.ok, JSON.stringify(profile));
  const documents = { contract: contractDoc, profile: profileDoc, manifest: f.inventory }, group = caseGroup(documents, { leases: frozenLeases(documents, held) });
  const fields = { ...f.fields, expected_nodes: [{ reference: EXPECTED_REF, text: EXPECTED }], ...more }, item = { id: 'synthetic-case', label: '合成', location: EXPECTED_REF, fields };
  const run = frozenRun({ groups: [group.group], sources: group.sources, items: [item], root: f.catalog.root, command_policy: f.catalog.policy }), catalog = lockedTreeOf(f.catalog);
  const lower = (draft: Record<string, unknown>): PlanSlots => {
    const lowered = lowerPlanIrRecord(draft, { run, item, catalog, objects: group.objects });
    assert.ok(lowered.ok, JSON.stringify(lowered));
    const read = readSlots(planDataOf(lowered.value as unknown as Record<string, unknown>));
    assert.ok(read.ok, JSON.stringify(read));
    return read.slots;
  };
  /** What the checks of the Hub have against the plan as it is sent, on the part of the tree that the Hub selects for them. */
  const hub = async (plan: Record<string, unknown>) => { const lowered = lowerPlanIrRecord(plan, { run, item, catalog, objects: group.objects }); assert.ok(lowered.ok, JSON.stringify(lowered)); return [...new Set((await hubSide(run, item.id, lowered.value.slots, treeLines(f.catalog as unknown as FlatCatalog), group.objects)).problems.map((row) => row.message))]; };
  const recipe = (slots: PlanSlots): GenerationInput => ({ slots, fields, contract: contract.contract, profile: profile.profile, plan_run: 'run_00000000000000000000000000', build: 'SYN_ORBIT_10_8_1' });
  return { lower, hub, recipe, download: (directory: string) => writeDownload(directory, run, f.catalog as unknown as FlatCatalog, group.objects), check: (draft: unknown) => checkPlanObject('plan.json', draft, run, catalog, undefined, undefined, group.objects) };
}
const device = { object: 'ORBIT_0', method: 'command', args: ['demo show'], keywords: {} };
const draft = (more: Record<string, unknown> = {}) => ({ schema: 'plan-ir@1', item: 'synthetic-case', handling: 'handled', text: '合成计划', steps: [device], expects: [{ after: 1, locator: LOCATOR }], ...more });
const blocks = (more: Record<string, unknown> = {}) => ({ schema: 'plan-ir@1', item: 'synthetic-case', handling: 'handled', text: '合成计划',
  blocks: [{ id: 'seen', kind: 'OBSERVE_ASSERT', call: device, assertions: [{ id: 'shown', output: 'seen', op: 'abs_found', literal: 'SYN-1', expectation: EXPECTED_REF, locator: LOCATOR, criterion: 'c1' }] }],
  criteria: [{ id: 'c1', expectation: EXPECTED_REF, locator: LOCATOR, kind: 'literal', operator: 'abs_found', literal: 'SYN-1', rationale: '合成理由' }],
  block_context: { preconditions: [], causal_links: [], responders: [] }, obligations: [{ expectation: EXPECTED_REF, status: 'asserted', assertions: ['shown'] }], ...more });
const judged = { after: 1, locator: LOCATOR, text: 'SYN-1', basis: 'model_judgment', rationale: '合成理由' };
const refusals = (result: { ok: boolean; problems: Array<{ pointer: string; message: string }> }): string[] => { assert.equal(result.ok, result.problems.length === 0); for (const { message } of result.problems) assertEnglish(message); return result.problems.map((problem) => problem.pointer); };

test('a field that a draft does not have is refused by its name wherever the lowering would drop it, and one without anything in it is let be', () => {
  const w = world();
  assert.deepEqual([w.check(draft()), w.check(blocks())].map(refusals), [[], []]);
  for (const [plan, at] of [
    [draft({ unmet: [{ missing: '合成缺口', next_action: '合成下一步' }] }), '/unmet'],
    [draft({ expects: [{ after: 1, locator: LOCATOR, literal: 'SYN-1' }] }), '/expects/0/literal'],
    [draft({ expects: [{ after: 1, locator: { ...LOCATOR, lines: [1, 2] } }] }), '/expects/0/locator/lines'],
    [draft({ expects: [{ after: 1, locator: { atom_id: 'a1', line_range: [1, 2] } }] }), '/expects/0/locator/line_range'],
    [draft({ steps: [{ ...device, object: 'client', method: 'shell', args: [], file: { path: '/tmp/a.txt', content: 'x', mode: '755' } }] }), '/steps/0/file/mode'],
    [blocks({ block_context: { preconditions: [], causal_links: [], responders: [], obligations: [] } }), '/block_context/obligations'],
    [blocks({ block_context: { preconditions: [{ id: 'p1', state: 'present', for: 'seen', established_by: ['seen'], locator: { ...LOCATOR, lines: [1, 2] } }], causal_links: [], responders: [] } }), '/block_context/preconditions/0/locator/lines'],
  ] as const) {
    const result = w.check(plan);
    assert.deepEqual(refusals(result), [at]);
    assert.ok(result.problems[0]!.message.includes(at.split('/').at(-1)!) && result.problems[0]!.message.includes('allowed: '), result.problems[0]!.message);
  }
  assert.ok(w.check(draft({ notes: 1 })).problems[0]!.message.includes('scripts'), 'every field that the place takes is listed');
  // The locator of such a row was read before anything had looked at it, and one without a reference ended the check with an error of the program.
  for (const [row, value] of [['preconditions', {}], ['causal_links', { reference: null }], ['responders', { ref: EXPECTED_REF }]] as const) {
    const { problems } = w.check(blocks({ block_context: { preconditions: [], causal_links: [], responders: [], [row]: [{ locator: value }] } }));
    assert.equal(problems[0]!.pointer, `/block_context/${row}/0/locator/reference`, JSON.stringify(problems));
  }
  assert.deepEqual(refusals(w.check(draft({ unmet: [], note: '' }))), [], 'a plan that passed on its devices had an empty list of this name');
});

test('a source on a block is sent to block_context.preconditions, and one on a step of a draft to the fields of a step', () => {
  const w = world(), source = { reference: EXPECTED_REF, text: EXPECTED }, [block] = blocks().blocks;
  for (const [field, value] of [['precondition_locator', LOCATOR], ['precondition_source', source]] as const) {
    const [problem] = w.check(blocks({ blocks: [{ ...block, [field]: value }] })).problems;
    assert.equal(problem!.pointer, `/blocks/0/${field}`); assert.ok(problem!.message.includes('/block_context/preconditions'), problem!.message);
  }
  const [problem] = w.check(draft({ steps: [{ ...device, precondition_source: source }] })).problems;
  assert.ok(problem!.message.includes('precondition_locator') && !problem!.message.includes('block_context'), problem!.message);
});

test('a malformed address binding is refused with its place, what stands there and what is taken, and never gives the address of another host', () => {
  const w = world(), bound = (binding: unknown) => w.check(draft({ address_bindings: { a: binding }, steps: [{ ...device, object: 'client', method: 'shell', args: ['echo ${addr:a}'] }, device], expects: [{ after: 2, locator: LOCATOR }] }));
  const chosen = bound({ role: 'client_host', family: 'ipv4', device: 'client0' });
  assert.deepEqual([refusals(chosen), Object.keys(chosen.addresses!)], [[], ['a']]);
  const refused = w.check(draft({ address_bindings: { a: { role: 'client_host', family: 'ipv4', device: 'client0' }, b: { role: 'client_host', family: 'ipv4', device: 'clientO' } } }));
  assert.deepEqual([refusals(refused), refused.addresses], [['/address_bindings/b/device'], chosen.addresses], 'a plan that is refused for something else has the addresses that its keys got');
  const lowered = w.lower(draft({ address_bindings: { a: { role: 'client_host', family: 'ipv4', device: 'client0' } }, steps: [{ ...device, object: 'client', method: 'shell', args: ['echo ${addr:a}'] }, device], expects: [{ after: 2, locator: LOCATOR }] }));
  assert.ok(lowered.steps.some((step) => step.args[0] === `echo ${chosen.addresses!.a}`), 'the address that the answer names is the one that is sent');
  for (const [binding, places, ...words] of [
    [{ family: 'ipv4' }, ['role'], 'client_host'], [{ role: 'client', family: 'ipv4' }, ['role'], '"client"', 'client_host'], [{ role: 'client_host', family: 'v4' }, ['family'], '"v4"', 'ipv4'],
    [{ role: 'client_host', family: 'ipv4', host: 'client0' }, ['host'], 'device'], [{ value: '198.51.100.9' }, ['role', 'family', 'value'], 'literal'], [null, [''], 'null'],
    [{ role: 'client_host', family: 'ipv4', device: 'clientO' }, ['device'], '"clientO"', 'client0'], [{ role: 'client_host', family: 'ipv4', literal: '198.51.100.9' }, ['literal'], '"198.51.100.9"', 'custom'],
  ] as Array<[unknown, string[], ...string[]]>) {
    const result = bound(binding), said = result.problems.map((problem) => problem.message).join('\n');
    assert.deepEqual(refusals(result), places.map((place) => `/address_bindings/a${place && '/' + place}`), JSON.stringify(binding));
    for (const word of words) assert.ok(said.includes(word), `${word} in ${said}`);
  }
});

/** A device that takes floating addresses and routes, on an environment that registers some addresses for its cases; `held` is what the Hub says of its leases. */
function floating(registered: string[], held: LeaseRow[], more: Record<string, unknown> = {}) {
  const f = fixture(), declared = (name: string, type: string, more = {}) => ({ name, type, native_type: { name: `synthetic-${type}`, grammar: 'synthetic-tree@1', declaration: `src:${BLOCK_ROOT}/json@1/p/types/${name}` }, ...more });
  const command = (words: string[], params: unknown[]) => ({ words, reference: `tree:${BLOCK_ROOT}/commands/${words.join('/')}`, signatures: [{ id: words.join('/'), reference: `src:${BLOCK_ROOT}/xml@1/x/commands/${words.join('/')}/arguments`, params }] }), group = declared('group', 'int', { minimum: 1, maximum: 9 });
  (f.catalog.entries as unknown[]).push(command(['demo', 'float'], [group, declared('address', 'ip_or_hostname')]), command(['no', 'demo', 'float'], [group]), ...[['demo', 'route'], ['no', 'demo', 'route']].map((words) => command(words, [declared('network', 'ipv4'), declared('prefix', 'int', { minimum: 0, maximum: 32 }), declared('gateway', 'ipv4')])));
  (f.catalog.policy.inverse_rules as unknown[]).push({ source_prefix: '/commands/demo/float', inverse_prefix: '/commands/no/demo/float', leading_parameters: 1 }, { source_prefix: '/commands/demo/route', inverse_prefix: '/commands/no/demo/route', leading_parameters: 3 });
  f.profileDoc.case_addresses = registered;
  return world(undefined, undefined, more, f, held);
}
const lease = (name: string, mine = true): LeaseRow => ({ key: `bed/bed-a/${name}`, until: null, mine }), DEVICES = [lease('dut0'), lease('dut1')];
const floats = (address_bindings: Record<string, unknown>) => draft({ address_bindings, steps: [...Object.keys(address_bindings).map((key, n) => ({ ...device, args: [`demo float ${n + 1} \${addr:${key}}`] })), device], expects: [{ after: Object.keys(address_bindings).length + 1, locator: LOCATOR }] });

// A case of a compile of 2026-12-26 needs two addresses that move from one device to the other. There was no place to register any, every address that is no machine's was refused, and 24 of 41 writers were sent back for one.
test('a plan gives two floating addresses of the environment to a device, by the role that chooses them and by their values, and the whole check takes it', async () => {
  const w = floating(['192.0.2.20-192.0.2.21'], DEVICES), free = { role: 'leased_ip', family: 'ipv4' }, chosen = w.check(floats({ fip_b: free, fip_a: free }));
  assert.deepEqual([refusals(chosen), chosen.addresses], [[], { fip_a: '192.0.2.20', fip_b: '192.0.2.21' }]);
  assert.deepEqual(w.lower(floats({ fip_a: free, fip_b: free })).steps.map((step) => step.args[0]), ['demo float 1 192.0.2.20', 'demo float 2 192.0.2.21', 'demo show', 'no demo float 2', 'no demo float 1']);
  assert.deepEqual(refusals(w.check(floats({ fip_a: { role: 'custom', family: 'ipv4', literal: '192.0.2.21' }, fip_b: free }))), []);
  assert.deepEqual(refusals(w.check(floats({ fip_a: free, fip_b: free, fip_c: free }))), ['/address_bindings/fip_c']);
  assert.deepEqual(refusals(w.check(floats({ fip_a: { ...free, subnet: '192.0.2.64/26' } }))), ['/address_bindings/fip_a/subnet']);
  // The task of a writer names the same ones, for the subnet they are on.
  const directory = await mkdtemp(join(tmpdir(), 'cc-case-addresses-'));
  try {
    await w.download(directory);
    assert.deepEqual((await loadRunStructuredContext(directory))!.bedFactsData!.segments.flatMap((segment) => (segment.case_addresses ? [[segment.subnet, segment.case_addresses]] : [])), [['192.0.2.0/26', ['192.0.2.20', '192.0.2.21']]]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('an address that nobody has is refused with what is true of it, and the plan that goes a way that the refusal names is taken', () => {
  const custom = (literal: string, family = 'ipv4') => floats({ fip: { role: 'custom', family, literal } }), by = (role: string, family = 'ipv4', more = {}) => floats({ fip: { role, family, ...more } });
  const told = (w: ReturnType<typeof world>, plan: unknown, code: string, pointer: string): string => { const { problems } = w.check(plan); assert.deepEqual(problems.map((row) => [row.code, row.pointer]), [[code, pointer]]); assertEnglish(problems[0]!.message); return problems[0]!.message; };
  const both = floating(['192.0.2.20-192.0.2.21', '2001:db8:1::20-2001:db8:1::20'], DEVICES), four = floating(['192.0.2.20-192.0.2.21'], DEVICES), none = floating([], DEVICES), wide = floating(['192.0.2.20-192.0.2.21', '192.0.2.75-192.0.2.76'], DEVICES);
  // It names the addresses of the run that can stand there, which one of the other family cannot, and sends the writer to them only where there are any.
  for (const [w, address, family, own] of [[both, '192.0.2.30', 'ipv4', '192.0.2.20-192.0.2.21'], [both, 'fd00:1::9', 'ipv6', '2001:db8:1::20'], [four, 'fd00:1::9', 'ipv6', null], [none, '192.0.2.30', 'ipv4', null]] as const) {
    const [facts, next] = told(w, custom(address, family), 'case-compile.address_off_bed', '/steps/0/args/0/command_parameters/1').split(' Next: ') as [string, string];
    assert.ok(facts.includes(`${family} addresses that this run may use for virtual services and floating addresses (${own ?? 'this run has none'})`) && !/segment of no|leased in this lineage/.test(facts), facts);
    assert.deepEqual([next.includes('one of those addresses'), next.includes('an interface address of a device under test')], [own !== null, true], next);
  }
  assert.deepEqual([custom('192.0.2.21'), by('leased_ip'), by('dut_interface'), by('leased_ip', 'ipv6'), by('dut_interface', 'ipv6')].map((plan) => refusals(both.check(plan))), [[], [], [], [], []]);
  assert.deepEqual([four.check(by('dut_interface', 'ipv6')), none.check(by('dut_interface'))].map(refusals), [[], []]);
  // The role that chooses one says the same. Of the 32 bindings of this role that the writers of a compile of 2026-12-26 wrote 22 named a subnet, and were told only that they have no address on it.
  for (const [w, family, more] of [[none, 'ipv4', {}], [none, 'ipv4', { subnet: '192.0.2.0/26' }], [four, 'ipv6', {}]] as const)
    assert.ok(told(w, by('leased_ip', family, more), 'address_binding_unresolved', '/address_bindings/fip').includes(`this run has no ${family} address for virtual services and floating addresses`));
  // Where the subnet is not the one of the binding that it shares a subnet with, either of the two alone is taken.
  const beside = (more: object) => floats({ lan: { role: 'dut_interface', family: 'ipv4', subnet: '192.0.2.0/26' }, fip: { role: 'leased_ip', family: 'ipv4', ...more } });
  assert.deepEqual([{ subnet: '192.0.2.64/26', same_subnet_as: 'lan' }, { same_subnet_as: 'lan' }, { subnet: '192.0.2.64/26' }].map((more) => refusals(wide.check(beside(more)))), [['/address_bindings/fip/subnet'], [], []]);
});

// The task asks a writer to name the address of the author that one of the environment takes the place of. A plan that did so for the network of a route was refused, and the same plan without the name was taken.
test('a network of the environment takes the place of a network of the author where a command gives it its mask, and is refused as an address', () => {
  const w = floating([], DEVICES, { steps: [{ text: 'demo route 198.51.100.0 24 198.51.100.1' }] });
  const route = (prefix: number, more = {}) => draft({ address_bindings: { net: { role: 'custom', family: 'ipv4', literal: '192.0.2.64', ...more }, gw: { role: 'client_host', family: 'ipv4', device: 'router0' } }, steps: [{ ...device, args: [`demo route \${addr:net} ${prefix} \${addr:gw}`] }, device], expects: [{ after: 2, locator: LOCATOR }] });
  const named = { author_case_literal: '198.51.100.0' };
  assert.deepEqual([refusals(w.check(route(26))), refusals(w.check(route(26, named))), w.lower(route(26, named)).replacements], [[], [], [{ case: '198.51.100.0', bed: '192.0.2.64' }]]);
  assert.ok(refusals(w.check(route(32, named))).includes('/address_bindings/net/author_case_literal'));
});

test('a placeholder that names no binding is refused where it stands, and a variable that the plan sets itself is let be', () => {
  const w = world(), sent = (line: string, key = 'rs_1') => w.check(draft({ address_bindings: { [key]: { role: 'client_host', family: 'ipv4', device: 'client0' } }, steps: [{ ...device, object: 'client', method: 'shell', args: [line] }, device], expects: [{ after: 2, locator: LOCATOR }] }));
  for (const line of ['echo ${addr:rs_1}', 'for i in 1 2; do echo ${i}; done', 'rs_1=x; echo ${rs_1}', 'echo $rs_1']) assert.deepEqual(refusals(sent(line)), [], line);
  for (const [line, told] of [['echo ${addr:rs-1}', '${addr:rs-1}; address_bindings declares: rs_1'], ['echo ${addr: rs_1}', '${addr: rs_1}; address_bindings declares: rs_1'], ['echo ${addr:}', '${addr:}; address_bindings declares: rs_1'], ['echo ${rs_1}', 'is written ${addr:rs_1}']] as const) {
    const result = sent(line);
    assert.deepEqual(refusals(result), ['/steps/0/args/0'], line); assert.ok(result.problems[0]!.message.includes(told), result.problems[0]!.message);
  }
  // On the device the line was called an incomplete command without an undo, and the writer wrote undos.
  const onDevice = w.check(draft({ address_bindings: { vip: { role: 'dut_interface', family: 'ipv4', device: 'dut0' } }, steps: [{ ...device, args: ['demo show ${vip}'] }, device], expects: [{ after: 2, locator: LOCATOR }] }));
  assert.deepEqual(refusals(onDevice), ['/steps/0/args/0']);
});

test('an expected result stated as unmet is refused with the one file the flow takes to its end, and the check takes that file', () => {
  const w = world(), gap = { expectation: EXPECTED_REF, status: 'unmet', assertions: [], missing: '合成：没有方法读出这个值', next_action: '合成：由维护者补上' };
  const result = w.check(blocks({ obligations: [gap] })), [problem] = result.problems;
  assert.deepEqual([refusals(result), problem!.code], [['/obligations/0/status'], 'expected_result_unmet']);
  const file = JSON.parse(/\{"schema".*\}(?=:)/.exec(problem!.message)![0]) as Record<string, unknown>;
  assert.deepEqual([file.item, file.handling, file.reason], ['synthetic-case', 'skipped', `${gap.missing}；${gap.next_action}`]);
  assert.deepEqual([w.check(file).ok, w.check(file).kind], [true, 'skipped']);
  assert.deepEqual(refusals(w.check(blocks({ obligations: [{ expectation: EXPECTED_REF, status: 'asserted', assertions: ['shown'], missing: '合成' }] }))), ['/obligations/0/missing'], 'a gap beside assertions would be read by nobody');
});

/** Two devices, each with a method for its command line, one for the commands of the engineer level and one for a partition. `scope`: what the record says of the session that the case runs in. */
const twoDevices = (scope?: Record<string, unknown> | Array<Record<string, unknown>>, change: (tree: Record<string, any>) => void = () => {}) => {
  const source_atoms = [{ id: 'a1', kind: 'action', text: '合成动作', quote_ref: 'src:x' }, ...(Array.isArray(scope) ? [{ id: 'a2', kind: 'action', text: '合成动作二', quote_ref: 'src:y' }] : []), { id: 'e', kind: 'expectation', text: EXPECTED, quote_ref: EXPECTED_REF }];
  const record = { schema: 'recompose-record@2', test_case_identifier: { id: 'SYN-BLOCK-1' }, traceability: { source_atoms }, test_inputs: { actions: [] }, expected_results: { slots: [] }, preconditions: [], open_issues: [], ...(Array.isArray(scope) ? { execution_parts: scope } : scope ? { execution_context: scope } : {}) };
  const f = fixture(), tree = f.catalog as Record<string, any>, calls = ['ORBIT_0', 'ORBIT_1'].flatMap((object) => ['cmd_config', 'cmd_eng', 'cmd_seg_config'].map((method) => ({ object, method })));
  for (const words of [['demo', 'tune'], ['no', 'demo', 'tune'], ['demo', 'show', 'core']]) { const declaration = `src:${tree.root}/xml@1/x/commands/${words.join('/')}`; tree.entries.push({ words, reference: `tree:${tree.root}/commands/${words.join('/')}`, signatures: [{ id: '1', reference: `${declaration}/arguments`, params: [], access: { name: 'CLI_LEVEL_ENGINEER', declaration, grammar: 'famx-command-tree@2' } }] }); }
  // A value for which the product has no undo command.
  tree.entries.push({ ...JSON.parse(JSON.stringify(tree.entries.find((entry: { words: string[] }) => entry.words.join(' ') === 'demo set')).replaceAll('demo/set', 'demo/rate')), words: ['demo', 'rate'] });
  change(tree);
  f.profileDoc.seats.push({ object: 'ORBIT_1', device: 'dut1', ordinal: 1 });
  f.profileDoc.allowed.push(...calls.map((call) => ({ ...call, reviewed: true, parameters: { line: 'device_cli' } })));
  return world((contract) => {
    contract.objects.push({ e: 'ORBIT_1', status: 'enabled' });
    contract.entries.push(...calls.map(({ object, method }) => ({ ...structuredClone(contract.entries.find((row: { f: string }) => row.f === 'command')), e: object, f: method })));
    contract.runtime.block_model.output_methods.push(...calls.map((call) => ({ ...call, output: 'raw_text' })));
    contract.runtime.global_session_after_partition = true;
  }, undefined, { source_atoms, recomposition: { receipt: `rec:${'9'.repeat(64)}`, record } }, f);
};
type Sent = { object: string; method: string; args: string[]; keywords: Record<string, string>; author_step_refs?: string[] };
const on = (object: string, line: string, method = 'cmd_config', more: Partial<Sent> = {}): Sent => ({ object, method, args: [line], keywords: {}, ...more }), AUTHOR = { author_step_refs: ['a1'] };
const GLOBAL = { segment: null, identity: { from_plan: true }, depth: 1, quote: '合成分组' }, PARTITION = { ...GLOBAL, segment: { named: false } };
/** The same calls as a draft in steps and as one in blocks, each with the place of a call in it. The last call is the one that is looked at. */
const FORMS: Array<[(at: number) => string, (calls: Sent[]) => Record<string, unknown>]> = [
  [(at) => `/steps/${at}/method`, (calls) => draft({ steps: calls, expects: [{ after: calls.length, locator: LOCATOR }] })],
  [(at) => `/blocks/${at}/call/method`, (calls) => {
    const made = calls.slice(0, -1).map(({ author_step_refs, ...call }, i) => ({ id: `b${i}`, kind: call.args[0]!.startsWith('demo show') ? 'OBSERVE_ONLY' : 'CONFIG', call, ...(author_step_refs ? { author_step_refs } : {}) }));
    return blocks({ blocks: [...made, { ...blocks().blocks[0]!, call: calls.at(-1)! }], block_context: { preconditions: [], causal_links: made.filter(({ kind }) => kind === 'CONFIG').map(({ id }) => ({ from: id, to: 'seen', locator: LOCATOR })), responders: [] } });
  }],
];

// Of the 173 records of one mind map five place their case in the global session. One of these cases is on two devices, and every command of the second one was refused, whatever the plan was (2026-12-26).
test('a record that places the case in the global session holds each device to its own global methods, and does not keep a plan to one device', () => {
  const calls = (second = 'cmd_config', first: Partial<Sent> = AUTHOR): Sent[] => [on('ORBIT_0', 'demo set 5', 'cmd_config', first), on('ORBIT_1', 'demo set 6', second), on('ORBIT_1', 'demo show')];
  for (const [at, plan] of FORMS) {
    for (const scope of [undefined, GLOBAL]) assert.deepEqual(refusals(twoDevices(scope).check(plan(calls()))), [], `${at(1)}, scope ${JSON.stringify(scope)}`);
    const w = twoDevices(GLOBAL), inside = w.check(plan(calls('cmd_seg_config'))).problems.filter((row) => row.pointer === at(1));
    assert.deepEqual(inside.map((row) => row.message), ['Received ORBIT_1.cmd_seg_config. The registered global methods of ORBIT_1 are ORBIT_1.cmd_config, ORBIT_1.cmd_eng.']);
    assert.ok(refusals(w.check(plan(calls('cmd_primary')))).includes(at(1)), 'a method that is not registered');
    assert.ok(refusals(w.check(plan(calls('cmd_config', {})))).includes('/execution_contexts'), 'no global call carries out an action of the author');
  }
});

// Case 19 of that mind map sets up a partition in the global session and works in it from then on, and no plan of it could pass.
test('a record that places each action in a scope of its own takes the plan that has each command there, and names the action of one that is elsewhere', async () => {
  const w = twoDevices([{ atom_id: 'a1', ...GLOBAL, quote: '合成分组' }, { atom_id: 'a2', ...PARTITION, quote: '合成分组' }]), second = { author_step_refs: ['a2'] };
  const calls = (first = 'cmd_config', then = 'cmd_seg_config'): Sent[] => [on('ORBIT_0', 'demo set 5', first, AUTHOR), on('ORBIT_0', 'demo set 6', then, second), on('ORBIT_0', 'demo show', 'cmd_seg_config')];
  for (const [at, plan] of FORMS) {
    assert.deepEqual([refusals(w.check(plan(calls()))), await w.hub(plan(calls()))], [[], []], at(0));
    // Each is undone where it was made, the partition first.
    assert.deepEqual(w.lower(plan(calls())).steps.filter((step) => step.cleanup).map(({ method, args }) => [method, args[0]]), [['cmd_seg_config', 'no demo set'], ['cmd_config', 'no demo set']]);
    const told = (sent: Sent[]) => w.check(plan(sent)).problems.filter((row) => row.pointer.endsWith('/method')).map((row) => [row.pointer, row.message]);
    assert.deepEqual(told(calls('cmd_config', 'cmd_config')), [[at(1), 'Received ORBIT_0.cmd_config, and it carries out the action(s) a2 of the author, which run in a partition. The registered partition methods are ORBIT_0.cmd_seg_config.']]);
    assert.deepEqual(told(calls('cmd_seg_config')), [[at(0), 'Received ORBIT_0.cmd_seg_config, and it carries out the action(s) a1 of the author, which run in the global session. The registered global methods are ORBIT_0.cmd_config, ORBIT_0.cmd_eng.']]);
    // What the author removes in the partition leaves what he made in the global session, and each has its own undo.
    const both = [on('ORBIT_0', 'demo set 5', 'cmd_config', AUTHOR), on('ORBIT_0', 'demo set 6', 'cmd_seg_config', second), on('ORBIT_0', 'no demo set', 'cmd_seg_config', second), on('ORBIT_0', 'demo show', 'cmd_seg_config')];
    assert.deepEqual([refusals(w.check(plan(both))), await w.hub(plan(both)), w.lower(plan(both)).steps.filter((step) => step.cleanup).map(({ method, args }) => [method, args[0]])], [[], [], [['cmd_config', 'no demo set']]]);
    const [first, then, look] = calls() as [Sent, Sent, Sent];
    assert.deepEqual(told([then, first, look]).map(([pointer]) => pointer), [at(0)], 'into the partition ahead of what sets it up');
    // An undo by hand goes through the session of the line that it undoes. Refused for the other one, it met all that the refusal asked for.
    const id = (n: number): string => (at(n).startsWith('/steps') ? `step_${n + 1}` : `b${n}`), byHand = (made: Sent[], ...undos: Array<[number, Sent]>) => ({ ...plan(made), cleanup_mode: 'manual', manual_cleanup_blocks: undos.map(([n, call]) => ({ step_or_block_id: id(n), call })) });
    const rated = [on('ORBIT_0', 'demo rate 5', 'cmd_config', AUTHOR), then, look], rate = (method: string) => byHand(rated, [0, on('ORBIT_0', 'demo rate 6', method)]);
    assert.deepEqual([refusals(w.check(rate('cmd_config'))), await w.hub(rate('cmd_config'))], [[], []]);
    assert.match(w.check(rate('cmd_seg_config')).problems.map(({ message }) => message).join(' | '), /The undo has to be sent in the session of the line that it undoes: this line is sent in the global session, and "demo rate 6" is given in the partition/);
    assert.match((await w.hub(rate('cmd_seg_config'))).join(' | '), /The undo has to be sent in the session of the line that it undoes/);
    // Another one that is right for a line of its own session is not named for it: moved as it was told, it was refused for that line.
    const inEach = [rated[0]!, on('ORBIT_0', 'demo rate 6', 'cmd_seg_config', second), look], rates = (...undos: Array<[number, string]>) => w.check(byHand(inEach, ...undos.map(([n, value]): [number, Sent] => [n, on('ORBIT_0', `demo rate ${value}`, 'cmd_seg_config')]))).problems.map(({ message }) => message).join(' | ');
    assert.match(rates([0, '1'], [1, '7']), /and "demo rate 1" is given in the partition/); assert.doesNotMatch(rates([0, '1'], [1, '7']), /"demo rate 7" is given/);
    assert.doesNotMatch(rates([1, '7']), /is given in the partition/);
    // A look in the global session is taken for what the author has in the partition, also as the only line, as the task of the writer says.
    if (at(0).startsWith('/steps')) { const outside = plan([on('ORBIT_0', 'demo set 5', 'cmd_config', AUTHOR), on('ORBIT_0', 'demo show', 'cmd_config', second)]); assert.deepEqual([w.check(outside).problems.map(({ message }) => message), await w.hub(outside)], [[], []]); }
    // The same line in the two sessions is two undos. The second one was dropped on the other device without a word.
    const two = byHand(calls(), [0, on('ORBIT_1', 'no demo set')], [1, on('ORBIT_1', 'no demo set', 'cmd_seg_config')]);
    assert.deepEqual(refusals(w.check(two)), ['/manual_cleanup_blocks/1/call/method']);
  }
});

// A case of that mind map sets a route with a command of the engineer level. Its record has no such line; with the one of its neighbour cmd_eng was refused for the session, and every other method for the level of the command.
// On 2026-12-23 a case in a partition lost a read in the same way: the refusal named two methods, and the check refuses both of them for this command.
test('a command of the engineer level goes through cmd_eng in whatever session the record places the case, and the undo of the program with it', () => {
  const read = (object: string, method: string): Sent => on(object, 'demo show core', method), tune = on('ORBIT_0', 'demo tune', 'cmd_eng', AUTHOR);
  const alone = (method: string): Sent[] => [tune, read('ORBIT_1', method), on('ORBIT_1', 'demo show')], beside = (method: string): Sent[] => [on('ORBIT_1', 'demo set 5', 'cmd_config', AUTHOR), ...alone(method)];
  const inside = (method: string): Sent[] => [on('ORBIT_0', 'demo set 5', 'cmd_seg_config', AUTHOR), read('ORBIT_0', method), on('ORBIT_0', 'demo show', 'cmd_seg_config')];
  for (const [, plan] of FORMS) {
    for (const [scope, calls] of [[undefined, alone], [GLOBAL, alone], [GLOBAL, beside], [PARTITION, inside]] as const) {
      const w = twoDevices(scope), told = `${plan(calls('cmd_eng')).blocks ? 'blocks' : 'steps'}, scope ${JSON.stringify(scope)}`;
      assert.deepEqual(refusals(w.check(plan(calls('cmd_eng')))), [], told);
      for (const method of ['cmd_config', 'cmd_seg_config']) assert.ok(w.check(plan(calls(method))).problems.some((row) => row.message.endsWith('methods of this device that can send it: cmd_eng')), `${told}, ${method}`);
    }
    assert.deepEqual(twoDevices(GLOBAL).lower(plan(alone('cmd_eng'))).steps.filter((step) => step.cleanup).map(({ object, method, args }) => [object, method, args[0]]), [['ORBIT_0', 'cmd_eng', 'no demo tune']]);
  }
});

// A pair of devices synchronises what one of them was given. The plan sends nothing of it to the other, and its undo there was refused as one that matches no command of the plan (18689, case 10).
test('an undo by hand on another device is taken where it takes back what the plan made on the first, and the check says that nobody has looked whether the other device has it', async () => {
  const calls = [on('ORBIT_0', 'demo set 5', 'cmd_config', AUTHOR), on('ORBIT_0', 'demo tune', 'cmd_eng'), on('ORBIT_1', 'demo show')];
  for (const [at, plan] of FORMS) {
    const w = twoDevices(), of = (...undos: Array<[number, Sent]>) => ({ ...plan(calls), cleanup_mode: 'manual', manual_cleanup_blocks: undos.map(([n, call]) => ({ step_or_block_id: at(n).startsWith('/steps') ? `step_${n + 1}` : `b${n}`, call })) }), sent = (one: Record<string, unknown>) => w.lower(one).steps.filter((step) => step.cleanup).map(({ object, args }) => [object, args[0]]);
    const own = [['ORBIT_0', 'no demo tune'], ['ORBIT_0', 'no demo set']], peer = on('ORBIT_1', 'no demo set');
    // Whichever command of the plan it is written for: the undos on the first device are the program's as ever.
    for (const n of [0, 1]) {
      const plan = of([n, peer]);
      assert.deepEqual([refusals(w.check(plan)), await w.hub(plan)], [[], []], `${at(n)}`);
      assert.deepEqual(sent(plan).toSorted(), [...own, ['ORBIT_1', 'no demo set']].toSorted());
    }
    // Also where it is written for the look on the other device, and where the first one has undone it in the plan: left out without a word, the other device kept it.
    const seen = of([2, peer]), gone = { ...plan([calls[0]!, on('ORBIT_0', 'no demo set'), calls[2]!]), cleanup_mode: 'manual', manual_cleanup_blocks: [{ step_or_block_id: at(0).startsWith('/steps') ? 'step_1' : 'b0', call: peer }] };
    if (at(2).startsWith('/steps')) { assert.deepEqual([refusals(w.check(seen)), await w.hub(seen)], [[], []]); assert.deepEqual(sent(seen).toSorted(), [...own, ['ORBIT_1', 'no demo set']].toSorted()); }
    assert.deepEqual([refusals(w.check(gone)), await w.hub(gone), sent(gone)], [[], [], [['ORBIT_1', 'no demo set']]]);
    // What the other device was given itself has its own undo, whichever command the writer put it beside: it is sent once on each.
    const both = [on('ORBIT_0', 'demo set 5', 'cmd_config', AUTHOR), on('ORBIT_1', 'demo set 5', 'cmd_config', AUTHOR), on('ORBIT_1', 'demo show')], first = on('ORBIT_0', 'no demo set'), id = (n: number): string => (at(n).startsWith('/steps') ? `step_${n + 1}` : `b${n}`);
    const byHand = (made: Sent[], ...undos: Array<[number, Sent]>) => ({ ...plan(made), cleanup_mode: 'manual', manual_cleanup_blocks: undos.map(([n, call]) => ({ step_or_block_id: id(n), call })) });
    for (const undos of [[[0, first], [1, peer]], [[1, first], [0, peer]], ...(at(2).startsWith('/steps') ? [[[2, peer]]] : [])] as Array<Array<[number, Sent]>>) assert.deepEqual([refusals(w.check(byHand(both, ...undos))), sent(byHand(both, ...undos)).toSorted()], [[], [['ORBIT_0', 'no demo set'], ['ORBIT_1', 'no demo set']]], JSON.stringify(undos));
    // Where the first device only cleared the way for what it made, the plan owes no undo there, and none on the other device either: the two are left out alike.
    const untune = (object: string): Sent => on(object, 'no demo tune', 'cmd_eng'), cleared = [untune('ORBIT_0'), on('ORBIT_0', 'demo tune', 'cmd_eng', AUTHOR), both[2]!];
    for (const undos of [[[1, untune('ORBIT_0')], [1, untune('ORBIT_1')]], [[1, untune('ORBIT_1')]]] as Array<Array<[number, Sent]>>) { const one = byHand(cleared, ...undos); assert.deepEqual([refusals(w.check(one)), await w.hub(one), sent(one).filter(([object]) => object === 'ORBIT_1')], [[], [], []], JSON.stringify(undos)); assert.match(w.check(one).disclosure!, /Not sent: .*the undo "no demo tune" on ORBIT_1 \(\/manual_cleanup_blocks\/\d\)/); }
    assert.doesNotMatch(w.check(byHand(both, [0, first], [1, peer])).disclosure!, /Not sent/);
    if (at(2).startsWith('/steps')) {
      // Beside a refusal the sentence says no more than it knows: the step that lacks its undo here is the one that the undo left out is for.
      const astray = w.check(byHand([both[0]!, both[2]!], [0, untune('ORBIT_0')], [1, first]));
      assert.ok(!astray.ok); assert.match(astray.disclosure!, /Not sent: the undo "no demo set" on ORBIT_0 \(\/manual_cleanup_blocks\/1\)\. The step that it is written for needs no undo\./); assert.doesNotMatch(astray.disclosure!, /every other step/);
      // One undo on the other device is one, behind however many looks it is written.
      const looks = byHand([both[0]!, both[2]!, both[2]!], [1, peer], [2, peer]);
      assert.deepEqual([refusals(w.check(looks)), sent(looks).toSorted()], [[], [['ORBIT_0', 'no demo set'], ['ORBIT_1', 'no demo set']]]);
      // So is one that is written for a step of the other device and for one of the first: it was sent there twice.
      const beside = byHand([both[0]!, on('ORBIT_1', 'demo tune', 'cmd_eng'), both[2]!], [1, untune('ORBIT_1')], [0, peer], [1, peer]);
      assert.deepEqual(sent(beside).toSorted(), [['ORBIT_0', 'no demo set'], ['ORBIT_1', 'no demo set'], ['ORBIT_1', 'no demo tune']]);
      // Each one that is left out is named.
      const seven = [1, 2, 3, 4, 5, 6, 7], none = byHand([both[0]!, both[2]!], ...seven.map((n): [number, Sent] => [1, on('ORBIT_1', `demo rate ${n}`)]));
      assert.deepEqual(seven.filter((n) => !w.check(none).disclosure!.includes(`"demo rate ${n}" on ORBIT_1 (/manual_cleanup_blocks/${n - 1})`)), []);
    }
    // A value that the plan set on the first device is set back on the other one too, wherever the undo is written.
    const rate = (object: string, value: number, more = {}): Sent => on(object, `demo rate ${value}`, 'cmd_config', more), rated = [rate('ORBIT_0', 5, AUTHOR), both[2]!];
    for (const n of at(1).startsWith('/steps') ? [0, 1] : [0]) { const one = byHand(rated, [0, rate('ORBIT_0', 6)], [n, rate('ORBIT_1', 6)]); assert.deepEqual([refusals(w.check(one)), await w.hub(one), sent(one).toSorted()], [[], [], [['ORBIT_0', 'demo rate 6'], ['ORBIT_1', 'demo rate 6']]], String(n)); }
    // What the plan made nowhere is one too many there as well, and it stands for no undo on the first device.
    const two = (first: Sent[]) => ({ ...plan([...first, on('ORBIT_1', 'demo show')]), cleanup_mode: 'manual', manual_cleanup_blocks: [{ step_or_block_id: at(0).startsWith('/steps') ? 'step_1' : 'b0', call: on('ORBIT_1', 'no demo tune', 'cmd_eng') }] });
    assert.match(w.check(two([on('ORBIT_0', 'demo set 5', 'cmd_config', AUTHOR)])).problems.map(({ message }) => message).join(' | '), /(?:^| \| )the cleanup has a further configuring command that matches no command the plan runs: "no demo tune"/);
  }
});

// The first look on the other device can find what the plan gave that device itself, and the look in vain can miss it for a reason of its own: the plan then passed where nothing had ever been synchronised.
test('a name that was removed on one device is gone on the other one only where no command of the plan has it there', () => {
  const w = twoDevices(undefined, (tree) => {
    const param = (type: string, more = {}) => ({ name: 'value', type, native_type: { name: `synthetic-${type}`, declaration: `src:${tree.root}/json@1/p/types/${type}`, grammar: 'synthetic-tree@1' }, ...more }), name = param('string'), index = param('int', { minimum: 1, maximum: 100 });
    for (const [words, params] of [['demo key import', [name, index]], ['no demo key', [name, index]], ['demo note', [name, name]]] as const) { const path = `/commands/${words.replaceAll(' ', '/')}`; tree.entries.push({ words: words.split(' '), reference: `tree:${tree.root}${path}`, signatures: [{ id: path, reference: `src:${tree.root}/xml@1/x${path}/arguments`, params }] }); }
    tree.policy.inverse_rules = [{ source_prefix: '/commands', inverse_prefix: '/commands/no' }, { source_prefix: '/commands/no', inverse_prefix: '/commands' }];
  });
  const A = 'ORBIT_0', B = 'ORBIT_1', key = 'demo key import kk 1', gone = 'no demo key kk 1', look = on(B, 'demo show'), first = on(A, key, 'cmd_config', AUTHOR);
  /** The name is looked for in vain at the end, and found at the look before it. */
  const said = (calls: Sent[], undos: Array<[number, Sent]> = []) => { const seen = calls.slice(0, -1).findLastIndex((call) => call.args[0] === 'demo show') + 1, found = w.check(draft({ steps: calls, expects: [{ ...judged, after: seen, text: 'kk' }, { after: calls.length, locator: LOCATOR, text: 'kk', op: 'not_found' }], ...(undos.length ? { cleanup_mode: 'manual', manual_cleanup_blocks: undos.map(([n, call]) => ({ step_or_block_id: `step_${n + 1}`, call })) } : {}) })); return refusals(found); };
  assert.deepEqual(said([first, look, on(A, gone), look]), [], 'what the first device was given came to the other one');
  assert.deepEqual(said([first, on(B, key), on(B, gone), look, on(A, gone), look]), [], 'and what the plan took away again there is no hindrance');
  assert.deepEqual(said([first, on(B, 'demo note kk vv'), look, on(A, gone), look], [[1, on(B, 'demo note kk ww')]]), ['/expects/1/text']);
  assert.deepEqual(said([first, on(B, key), look, on(A, gone), look], [[1, on(B, gone)]]), ['/expects/1/text']);
  assert.deepEqual(said([first, look, on(A, gone), on(B, key), look], [[3, on(B, gone)]]), ['/expects/1/text']);
});

// "the value is not one of the declared values" was the whole answer. Of 22 writers that gave such a value, a path, six wrote its first word alone, and five of them were sent back for it, one twice (2026-12-26).
test('a value that a parameter does not take is told with what came and what the parameter takes, and a plan with a value of that kind is accepted', () => {
  const f = fixture(), names = ['host', 'file', 'index', 'tag'];
  f.profileDoc.allowed.push({ object: 'ORBIT_0', method: 'load', reviewed: true, parameters: Object.fromEntries(names.map((name) => [name, 'material'])) });
  const w = world((contract) => {
    const like = contract.types.text, source = contract.roles.device_cli.source, kind = (name: string, catalog_type: string, more: Record<string, unknown>) => ({ ...like, declaration: { ...like.declaration, name, catalog_type }, ...more });
    Object.assign(contract.types, { host: kind('host', 'string', { pattern: '^[a-z][a-z0-9]{0,9}$' }), file: kind('file', 'enum', { values: ['pool/keys/node.pem'] }), index: kind('index', 'int', { minimum: 1, maximum: 3 }), tag: kind('tag', 'string', { maxLength: 4 }) });
    contract.roles.material = { source };
    contract.effects.material = { source, roles: ['material'], budget: 9, allowed_literals: [], command_roles: [] };
    contract.entries.push({ ...structuredClone(contract.entries[0]), f: 'load', dispatch: 'direct_method_call', signature: { parameters: names.map((name) => ({ name, kind: 'positional_only', required: true, default: null })), required: names, optional: [], text: '(fixture)' }, typed_authority: { source, parameters: Object.fromEntries(names.map((name) => [name, { type: name, role: 'material' }])), effects: ['material'] } });
  }, undefined, undefined, f);
  const check = (args: string[]) => w.check(draft({ steps: [{ ...device, method: 'load', args }, device], expects: [{ after: 2, locator: LOCATOR }] })), refused = check(['node 1', 'pool', '9', 'large']);
  assert.deepEqual(refusals(refused), names.map((_, i) => `/steps/0/args/${i}`));
  assert.deepEqual(refused.problems.map((row) => /\((got .*)\)$/.exec(row.message)?.[1]), ['got "node 1"; allowed: characters that match ^[a-z][a-z0-9]{0,9}$', 'got "pool"; allowed: "pool/keys/node.pem"', 'got "9"; allowed: 1 to 3', 'got "large"; allowed: at most 4 characters']);
  assert.deepEqual(refusals(check(['node1', 'pool/keys/node.pem', '3', 'tiny'])), []);
});

test('a count of a plan in steps stands in the workbook as the executor reads it, and the auditor sees it', () => {
  const w = world();
  for (const expect of [{ ...judged, count: 3 }, { ...judged, op: 'found_times', count: 3 }]) {
    const plan = draft({ steps: [device, device], expects: [expect, { ...judged, after: 2 }] });
    assert.deepEqual(refusals(w.check(plan)), []);
    const slots = w.lower(plan), recipe = w.recipe(slots), model = coreModel(generateWorkbook(recipe)), read = readWorkbook(model, recipe);
    assert.ok(read.ok, JSON.stringify(read));
    assert.deepEqual(read.executions.filter((row) => row.assertion).map(({ object, method, args, i }) => [object, method, args, i]), [['check', 'found_times', ['SYN-1'], '3'], ['check', 'literal', ['SYN-1'], undefined]]);
    // Another count, or none, is no longer the plan's.
    for (const count of ['2', '']) {
      const broken = structuredClone(model), cell = broken.sheets[0]!.rows.flatMap((row) => row.cells).find((one) => one.reference.startsWith('I') && one.text === '3')!;
      cell.text = count;
      assert.equal(readWorkbook(broken, recipe).ok, false, `count ${JSON.stringify(count)}`);
    }
    const record = { schema: 'recompose-record@2', test_case_identifier: { id: 'SYN-BLOCK-1' }, traceability: { source_atoms: [{ id: 'a1', kind: 'action', text: '合成动作', quote_ref: 'src:x' }, { id: 'e', kind: 'expectation', text: EXPECTED, quote_ref: EXPECTED_REF }] }, test_inputs: { actions: [] }, expected_results: { slots: [] }, preconditions: [], open_issues: [] };
    const brief = fidelityBrief('synthetic-case', record, slots)!;
    assert.deepEqual(brief.blocks.map((block) => block.asserts), [[{ op: 'found_times', text: 'SYN-1', count: 3 }], [{ op: 'found', text: 'SYN-1' }]]);
  }
  assert.deepEqual(refusals(w.check(draft({ expects: [{ ...judged, op: 'not_found', count: 3 }] }))), ['/expects/0/count']);
  assert.deepEqual(refusals(w.check(draft({ expects: [{ ...judged, text: 'demo', count: 1 }] }))), ['/expects/0/count'], 'the echo of the command has the text once already');
  assert.deepEqual(refusals(w.check(draft({ expects: [{ ...judged, op: 'found_times' }] }))), ['/expects/0/count']);
});

test('a check of the number beside a text goes from a draft in steps to the executor and to the auditor, and is refused where its range is not whole or the command has such a number', () => {
  const w = world(), age = { ...judged, op: 'number_before', text: '(s)', min: 45, max: 60 }, plan = draft({ expects: [age] });
  assert.deepEqual(refusals(w.check(plan)), []);
  const slots = w.lower(plan), recipe = w.recipe(slots), model = coreModel(generateWorkbook(recipe)), read = readWorkbook(model, recipe);
  assert.ok(read.ok, JSON.stringify(read));
  const [{ object, method, args }] = read.executions.filter((row) => row.assertion), finds = (output: string): boolean => new RegExp(args[0]!).test(output);
  assert.deepEqual([object, method, finds('age 58(s)'), finds('age 62(s)'), finds('age 158(s)'), finds('')], ['check', 'found', true, false, false, false]);
  const record = { schema: 'recompose-record@2', test_case_identifier: { id: 'SYN-BLOCK-1' }, traceability: { source_atoms: [{ id: 'a1', kind: 'action', text: '合成动作', quote_ref: 'src:x' }, { id: 'e', kind: 'expectation', text: EXPECTED, quote_ref: EXPECTED_REF }] }, test_inputs: { actions: [] }, expected_results: { slots: [] }, preconditions: [], open_issues: [] };
  assert.deepEqual(fidelityBrief('synthetic-case', record, slots)!.blocks.map((block) => block.asserts), [[{ op: 'number_before', text: '(s)', min: 45, max: 60 }]]);
  for (const [change, at] of [[{ max: undefined }, '/expects/0/max'], [{ min: 61 }, '/expects/0/max'], [{ op: 'found_times', count: 1 }, '/expects/0/min'], [{ op: undefined }, '/expects/0/min'], [{ min: 'ten' }, '/expects/0/min']] as const) assert.ok(refusals(w.check(draft({ expects: [JSON.parse(JSON.stringify({ ...age, ...change }))] }))).includes(at), JSON.stringify(change));
  assert.deepEqual(refusals(w.check(draft({ steps: [{ ...device, args: ['demo set 50'] }], expects: [{ ...age, op: 'number_after', text: 'set' }] }))), ['/expects/0/text']);
  // A draft in blocks says it in the assertion and in the criterion, and the two have to be alike.
  const inBlocks = (min: number): ReturnType<typeof w.check> => { const one = blocks(), [block] = one.blocks, [criterion] = one.criteria, range = { literal: '(s)', max: 60 }; return w.check({ ...one, blocks: [{ ...block!, assertions: [{ ...block!.assertions[0]!, ...range, op: 'number_before', min: 45 }] }], criteria: [{ ...criterion!, ...range, operator: 'number_before', min }] }); };
  assert.deepEqual([45, 40].map((min) => refusals(inBlocks(min))), [[], ['/blocks/0/assertions/0/criterion']]);
});

test('the task names the ops of a check in steps, and the task and the look-up a comparison of two kept values, exactly where the self-check takes them', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'check-plan-drafts-')), capture = (id: string) => ({ id, kind: 'CAPTURE', call: device, register: id });
  t.after(() => rm(dir, { recursive: true, force: true }));
  const compared = (relation: string, ...more: string[]) => { const draft = blocks(); return { ...draft, blocks: [...draft.blocks, capture('one'), capture('two'), { id: 'both', kind: 'CAPTURE_COMPARE', left: 'one', right: 'two', output: 'two', relation, expectation: EXPECTED_REF, locator: LOCATOR, criterion: 'c2' }],
    criteria: [...draft.criteria, { id: 'c2', expectation: EXPECTED_REF, locator: LOCATOR, kind: 'capture_relation', operator: 'abs_found', relation, rationale: '合成理由' }], obligations: [{ expectation: EXPECTED_REF, status: 'asserted', assertions: ['shown', 'both', ...more] }] }; };
  const named: string[] = [];
  for (const [name, one] of Object.entries({
    whole: world(),
    // As the contract of the executor stood on 2026-12-23: the task listed both relations, and the self-check refused every plan with one.
    flags: world((contract) => { delete contract.runtime.block_model.checkpoint_expected_register; delete contract.runtime.block_model.checkpoint_result_register; }),
    method: world(undefined, (method) => method !== 'differs_literal' && method !== 'not_found'),
  })) {
    await one.download(join(dir, name));
    let look = '';
    assert.equal(await contractLookup(['--run', name, '--block', 'CAPTURE_COMPARE'], { cwd: dir, out: (text) => { look += text; }, err: (text) => { look += text; } }), 0, look);
    const taken = ['same', 'differs'].filter((relation) => one.check(compared(relation)).ok), checks = await checksOfRun(join(dir, name));
    assert.deepEqual(checks!.relations, taken, name);
    assert.deepEqual(/relation runs for ([a-z, ]+)/.exec(look)?.[1]!.split(', ') ?? [], taken, `${name}: ${look}`);
    const refusedOp = (op: string): boolean => one.check(draft({ expects: [{ ...judged, op, ...(op === 'found_times' ? { count: 3 } : op.startsWith('number_') ? { min: 45, max: 60 } : {}) }] })).problems.some((problem) => problem.pointer === '/expects/0/op');
    assert.deepEqual(checks!.steps, ['not_found', 'equals', 'found_times', 'number_before', 'number_after'].filter((op) => !refusedOp(op)), name);
    // What a writer can say that this executor lacks is what the self-check takes of no plan.
    assert.deepEqual([...checks!.lacks!].sort(), [...['not_found', 'equals', 'found_times', 'number_before', 'number_after'].filter(refusedOp), ...['same', 'differs'].filter((relation) => !taken.includes(relation))].sort(), name);
    named.push(taken.join());
  }
  assert.deepEqual(named, ['same,differs', '', 'same']);
  // A run that an earlier version of the pack opened froze a schema that has no place for the range of a number, and its self-check refuses one.
  const file = join(dir, 'whole', 'run.json'), run = JSON.parse(await readFile(file, 'utf8')) as Record<string, any>, offered = async (): Promise<string[]> => { const checks = await checksOfRun(join(dir, 'whole')); return [...checks!.steps, ...checks!.blocks].filter((op) => op.startsWith('number_')); };
  assert.deepEqual(await offered(), ['number_before', 'number_after', 'number_before', 'number_after']);
  delete run.slots.schema.properties.plan.items.properties.data.properties.expects.items.properties.min;
  await rm(file); await writeFile(file, JSON.stringify(run));
  assert.deepEqual(await offered(), []);
  assert.ok(!(await checksOfRun(join(dir, 'whole')))!.lacks!.some((kind) => kind.startsWith('number_')), 'that the run has no place for a check is not said of the executor');
  assert.ok(world().check(compared('same', 'both_reverse')).ok, 'the second check of a comparison, which the program makes, may be named too');
});

// None of these drafts named a step of the author at first, and two lacked the criterion of a check against a kept text: a writer that kept to one was sent back for it.
test('the draft that the look-up shows around a kind of block is taken by the check once the values in <> are filled in', async (t) => {
  const record = { schema: 'recompose-record@2', test_case_identifier: { id: 'SYN-BLOCK-1' }, traceability: { source_atoms: [{ id: 'a1', kind: 'action', text: '合成动作', quote_ref: 'src:x' }, { id: 'a2', kind: 'expectation', text: EXPECTED, quote_ref: EXPECTED_REF }] }, test_inputs: { actions: [] }, expected_results: { slots: [] }, preconditions: [], open_issues: [] };
  const dir = await mkdtemp(join(tmpdir(), 'check-plan-drafts-')), more = { recomposition: { receipt: `rec:${'9'.repeat(64)}`, record } };
  t.after(() => rm(dir, { recursive: true, force: true }));
  // Not RESTORE_FROM: whatever its form, the lowering refuses a command without an undo of its own, and takes no restore for one.
  for (const [name, w, kinds] of [['run', world(undefined, undefined, more), ['CONFIG', 'OBSERVE_ASSERT', 'OBSERVE_ONLY', 'CAPTURE', 'CAPTURE_COMPARE', 'EXPECT_FROM', 'SLEEP', 'STEP']], ['cells', world(undefined, undefined, more, cellFixture()), ['SELECT_CELL']]] as const) {
    await w.download(join(dir, name));
    for (const kind of kinds) {
      let look = '';
      assert.equal(await contractLookup(['--run', name, '--block', kind], { cwd: dir, out: (text) => { look += text; }, err: (text) => { look += text; } }), 0, look);
      const shown = look.split(/^# A whole draft with it, .*\n/m)[1]!.replaceAll('<id of the case>', 'synthetic-case').replace(/<(?:tree: )?reference of the (?:manual|expected result)>/g, EXPECTED_REF);
      assert.deepEqual(w.check(JSON.parse(shown)).problems, [], kind);
    }
  }
});

test('an op that expects does not have is refused with what a check there can say: writers put the found of blocks into it', () => {
  const w = world();
  for (const op of ['found', 'abs_found', null, '']) {
    const result = w.check(draft({ expects: [{ ...judged, op }] })), [problem] = result.problems;
    assert.deepEqual(refusals(result), ['/expects/0/op']);
    assert.ok(problem!.message.startsWith(`op received ${JSON.stringify(op)}; leave op out where the text has to be found. It takes not_found, equals, found_times, `), problem!.message);
  }
  assert.deepEqual(refusals(w.check(draft({ expects: [{ ...judged, op: 'found', literal: 'SYN-1' }] }))), ['/expects/0/op', '/expects/0/literal'], 'the rest of the entry is checked too');
});

test('an op that the executor of the run does not carry out is refused at its place with those it does', () => {
  const without = (op: string) => (contract: Record<string, any>) => { contract.runtime.block_model.operators = contract.runtime.block_model.operators.filter((row: { op: string }) => row.op !== op); };
  const said = (w: ReturnType<typeof world>, expect: Record<string, unknown>, field = 'op') => { const result = w.check(draft({ expects: [{ ...judged, ...expect }] })); assert.deepEqual(refusals(result), [`/expects/0/${field}`]); return result.problems[0]!.message; };
  assert.match(said(world(), { op: 'equals' }), /"equals"; the executor of this run carries out in expects: not_found, found_times, number_before, number_after, no op/);
  const asked = (w: ReturnType<typeof world>, op: string) => { const plan = blocks(), [block] = plan.blocks, [criterion] = plan.criteria, result = w.check({ ...plan, blocks: [{ ...block!, assertions: [{ ...block!.assertions[0]!, op }] }], criteria: [{ ...criterion!, operator: op }] }); return result.problems.map((problem) => [problem.pointer, problem.message]); };
  assert.deepEqual(asked(world(), 'equals'), [['/blocks/0/assertions/0/op', 'op received "equals"; the executor of this run carries out for a literal: found, not_found, abs_found, found_times, number_before, number_after']]);
  // The count was read as nothing: the check then only looked whether the text is there.
  for (const change of [without('found_times'), (contract: Record<string, any>) => { contract.runtime.found_times_supported = false; }]) {
    assert.match(said(world(change), { op: 'found_times', count: 3 }), /^op received "found_times"; the executor of this run carries out in expects: not_found, number_before, number_after, no op/);
    assert.match(said(world(change), { count: 3 }, 'count'), /^The program makes op from this field\. op received "found_times"; /);
  }
  // The number beside a text needs a method that searches with a pattern, and the contract says that of its op found.
  for (const change of [without('found'), (contract: Record<string, any>) => { contract.runtime.block_model.operators.find((row: { op: string }) => row.op === 'found').matching = 'literal'; }]) assert.match(said(world(change), { op: 'number_after', min: 1, max: 9 }), /"number_after"; the executor of this run carries out in expects: not_found, found_times, no op/);
});

test('an answer that ends early names the parts of the check that have not run, and a script that Python does not take keeps none from running', () => {
  const w = world(), form = w.check(draft({ notes: 'x' })), sources = w.check(draft({ expects: [{ after: 1, locator: { atom_id: 'a9' } }] })), unsaid = { after: 1, locator: LOCATOR, text: 'SYN-absent' }, whole = w.check(draft({ steps: [device, { ...device, object: 'client', method: 'shell', args: ['tail -f /tmp/x'] }] }));
  assert.deepEqual([form, sources, whole].map((result) => [result.ok, result.problems.length > 0]), [[false, true], [false, true], [false, true]]);
  assert.ok(form.disclosure!.includes('addresses') && form.disclosure!.includes('Hub checks'), form.disclosure);
  assert.ok(!sources.disclosure!.includes('addresses') && sources.disclosure!.includes('Hub checks'), sources.disclosure);
  assert.ok(whole.hub_checks!.some((row) => row.ran) && !whole.disclosure!.startsWith('Not checked yet'), whole.disclosure);
  const host = { ...device, object: 'client', method: 'shell' }, file = { path: '/tmp/a.py', content: 'print(1' };
  assert.deepEqual(w.check(draft({ steps: [{ ...host, args: [], file }, { ...host, args: ['tail -f /tmp/x'] }, device], expects: [{ after: 3, locator: LOCATOR }] })).problems.map((row) => row.code), ['host_command_open', 'host_file_syntax']);
  const known = w.check(draft({ address_bindings: { a: { role: 'client_host', family: 'ipv4', device: 'client0' } } })).addresses!.a;
  assert.deepEqual(w.check(draft({ steps: [{ ...device, args: ['demo sho'] }, { ...host, args: [`ping ${known}`] }, device], expects: [unsaid] })).problems.map((row) => row.code), ['invalid_ir', 'forbidden_bed_literal', 'command_not_in_tree'], 'a part tells all that it finds');
});

/** demo link has a declared pair, and what demo lamp sets the executor clears by itself. */
const undoWorld = (more: string[][] = []) => {
  const f = fixture(), tree = f.catalog as Record<string, any>;
  tree.policy.inverse_alternatives = [['on', 'off']];
  for (const words of [['demo', 'link', 'on'], ['demo', 'link', 'off'], ['demo', 'lamp'], ['no', 'demo', 'lamp'], ...more]) tree.entries.push({ words, reference: `tree:${tree.root}/commands/${words.join('/')}`, signatures: [{ id: '1', reference: `src:${tree.root}/xml@1/x/commands/${words.join('/')}/arguments`, params: [] }] });
  return world((contract) => { contract.cleanup = { source: 'fixture/clear', sha256: 'a'.repeat(64), objects: ['ORBIT_0'], rules: [{ prefixes: ['demo lamp'], clears: ['clear demo lamp'] }] }; }, undefined, undefined, f);
};
const byHand = (...undos: Array<[string, string]>) => ({ cleanup_mode: 'manual', manual_cleanup_blocks: undos.map(([step_or_block_id, undo]) => ({ step_or_block_id, call: { ...device, args: [undo] } })) });

test('an undo that the writer gives is compared with the one of the command tree: the right one is taken, and another is refused with the right one named', () => {
  const w = undoWorld(), given = (undo: string) => w.check(draft({ ...byHand(['step_1', undo]), steps: [{ ...device, args: ['demo set 5'] }, device], expects: [{ after: 2, locator: LOCATOR }] })), other = given('demo set 6');
  assert.deepEqual(refusals(given('no demo set')), []);
  assert.deepEqual([other.ok, other.problems.map((row) => [row.pointer, row.message.includes('/commands/no/demo/set')])], [false, [['/steps/0/args/0', true]]], JSON.stringify(other.problems));
});

test('an undo by hand for a command that needs none is sent where it undoes what the executor would clear, and else takes the place of no other', () => {
  const w = undoWorld(), others = ['demo link off', 'no demo set'];
  for (const [lines, undo, sent] of [
    [['demo set 5', 'demo show', 'demo link on'], 'no demo set', others],
    [['demo set 5', 'demo lamp', 'demo link on'], 'demo link off', others],
    [['demo set 5', 'demo lamp', 'demo link on'], 'demo lamp', others],
    [['demo set 5', 'demo lamp', 'demo link on'], 'no demo lamp', ['demo link off', 'no demo lamp', 'no demo set']],
    [['demo set 5', 'demo link on', 'demo link off', 'demo link on'], 'demo link off', others],
  ] as const) {
    const plan = draft({ ...byHand(['step_2', undo]), steps: [...lines.map((line) => ({ ...device, args: [line] })), device], expects: [{ after: lines.length + 1, locator: LOCATOR }] });
    assert.deepEqual(refusals(w.check(plan)), [], `${lines[1]}: ${undo}`);
    assert.deepEqual(w.lower(plan).steps.filter((step) => step.cleanup).map((step) => step.args[0]), sent, `${lines[1]}: ${undo}`);
  }
  const unknown = w.check(draft({ ...byHand(['step_2', 'no demo lamp 7']), steps: ['demo set 5', 'demo lamp', 'demo link on', 'demo show'].map((line) => ({ ...device, args: [line] })), expects: [{ after: 4, locator: LOCATOR }] }));
  assert.deepEqual(refusals(unknown), ['/manual_cleanup_blocks/0/call/args/0'], 'what is no command is said, also where nothing needs it');
});

test('a device command in an observation counts for the undo as the check of the commands counts it', () => {
  const w = undoWorld(), [seen] = blocks().blocks, see = (id: string, line = 'demo show') => ({ ...seen!, id, call: { ...device, args: [line] }, assertions: [{ ...seen!.assertions[0]!, id: `${id}_x`, output: id }] }), config = (id: string, line: string) => ({ id, kind: 'CONFIG', call: { ...device, args: [line] } });
  const plan = (rows: Array<{ id: string; kind: string; call: { args: string[] } }>, more: Record<string, unknown> = {}) => { const all = [...rows, see('seen')]; return blocks({ blocks: all, block_context: { preconditions: [], causal_links: rows.map(({ id }) => ({ from: id, to: 'seen', locator: LOCATOR })), responders: [] }, obligations: [{ expectation: EXPECTED_REF, status: 'asserted', assertions: all.flatMap(({ id, kind }) => (kind === 'CONFIG' ? [] : [`${id}_x`])) }], ...more }); };
  const undos = (draft: Record<string, unknown>) => { assert.deepEqual(refusals(w.check(draft)), []); return w.lower(draft).steps.filter((step) => step.cleanup).map((step) => step.args[0]); };
  assert.deepEqual(undos(plan([see('on', 'demo link on')])), ['demo link off'], 'the check asked for this undo, and the program did not write it');
  assert.deepEqual(undos(plan([config('on', 'demo link on'), see('off', 'demo link off')])), [], 'the program wrote an undo that the check refused, and its writer could not take it out');
  assert.deepEqual(undos(plan([config('set', 'demo set 5'), see('on', 'demo link on')], byHand(['on', 'demo link off']))), ['demo link off', 'no demo set'], 'an undo by hand stood at the wrong place');
});

// The lowering asked the tree for the commands of a plan and the undo command of each in one selection. The reads took two of its lines each, and a right plan was refused long before it had as many commands as the check takes.
test('a plan may have as many different device commands as the check of the sent plan takes, and the check names its bound for one more', () => {
  const words = Array.from({ length: 43 }, (_, n) => `k${n}`), w = undoWorld(words.flatMap((word) => [['demo', word], ['no', 'demo', word], ['demo', 'show', word]]));
  const { criteria: _criteria, obligations: _obligations, ...bare } = blocks();
  const plan = (reads: number) => ({ ...bare,
    blocks: [...words.map((word) => ({ id: word, kind: 'CONFIG', call: { ...device, args: [`demo ${word}`] } })), ...words.slice(0, reads).map((word) => ({ id: `see_${word}`, kind: 'OBSERVE_ASSERT', call: { ...device, args: [`demo show ${word}`] }, description: '合成观察', assertions: [{ op: 'abs_found', literal: 'SYN-1' }] }))],
    block_context: { preconditions: [], causal_links: words.map((from) => ({ from, to: 'see_k0', locator: LOCATOR })), responders: [] } });
  // 43 settings, 43 undo commands, 40 reads and the two lines of the test case: the 128 that the check takes.
  assert.deepEqual(refusals(w.check(plan(40))), []);
  assert.deepEqual(w.lower(plan(40)).steps.filter((step) => step.cleanup).map((step) => step.args[0]), words.map((word) => `no demo ${word}`).reverse());
  assert.deepEqual(w.check(plan(41)).problems.map((row) => row.message), [SELECTION_LIMIT]);
});

/**
 * A seat whose method takes a prompt and a timeout. The undo of demo host make asks on the device, as the product declares; demo fetch asks too, and the product does not say so. The rule of the product gives demo cert bind, demo tls level and
 * demo timer an undo that the tree does not have, and demo pool drop one that needs more than the line has. demo key import has none either, and no demo key takes the key away. demo relay on takes one argument more than its opposite.
 * cleared: what the executor clears by itself.
 */
const askingWorld = (cleared: string[] = []) => {
  const f = fixture(), tree = f.catalog as Record<string, any>, param = (type: string) => ({ type, native_type: { name: type, declaration: `src:${tree.root}/json@1/p/types/${type}`, grammar: 'synthetic-tree@1' } }), text = param('string'), number = param('int');
  for (const [line, ...types] of [['demo host make', text, text], ['demo host drop', text], ['demo host start', text], ['demo host stop', text], ['demo cert bind', text, number], ['demo cert release', text, text], ['demo key import', text, number], ['demo key activate', text, number], ['no demo key', text, number], ['demo limit', number, text], ['demo tls level', text, text], ['demo timer', number], ['demo pool add', text, number], ['no demo pool add', text],
    ['demo pool drop', text], ['demo pool make', text, number], ['demo relay on', text, number], ['demo relay off', text], ['demo fetch', text], ['no demo fetch', text], ['reboot']] as Array<[string, ...Array<Record<string, unknown>>]>)
    tree.entries.push({ words: line.split(' '), reference: `tree:${tree.root}/commands/${line.replaceAll(' ', '/')}`, signatures: [{ id: '1', reference: `src:${tree.root}/xml@1/x/${line.replaceAll(' ', '/')}/arguments`, params: types.map((type, n) => ({ name: `p${n}`, ...type })) }] });
  const rule = (source: string, inverse: string, leading_parameters?: number) => ({ source_prefix: `/commands/${source}`, inverse_prefix: `/commands/${inverse}`, ...(leading_parameters === undefined ? {} : { leading_parameters }) });
  tree.policy = { ...tree.policy, inverse_rules: [rule('demo', 'no/demo'), rule('no/demo', 'demo'), rule('demo/host/make', 'demo/host/drop', 1), rule('demo/host/start', 'demo/host/stop', 1), rule('demo/pool/drop', 'demo/pool/make', 1)], inverse_alternatives: [['on', 'off']], confirmations: [{ command_prefix: '/commands/demo/host/drop', prompt: 'sure:', answer: 'YES' }] };
  Object.assign((f.profileDoc as Record<string, any>).allowed.find((row: { method: string }) => row.method === 'command').parameters, { prompt: 'runner_option', timeout: 'runner_option' });
  return world((contract) => {
    const command = contract.entries.find((row: { f: string }) => row.f === 'command'), of = (name: string) => ({ declaration: { ...contract.types.text.declaration, name } });
    for (const [name, type] of [['prompt', 'runner_prompt'], ['timeout', 'runner_timeout']] as const) { command.signature.parameters.push({ name, kind: 'positional_or_keyword', required: false, default: 'None' }); command.signature.optional.push(name); command.typed_authority.parameters[name] = { type, role: 'runner_option' }; }
    Object.assign(contract.types, { runner_prompt: of('runner_prompt'), runner_timeout: { ...of('runner_timeout'), declaration: { ...of('runner_timeout').declaration, catalog_type: 'int' }, minimum: 1, maximum: 600 } });
    contract.roles.runner_option = { source: contract.roles.device_cli.source };
    contract.effects.command.roles.push('runner_option'); delete contract.effects.command.command_scope;
    contract.destructive = { source: 'fixture/destructive.json', sha256: 'e'.repeat(64), segments: ['reboot', 'poweroff'] };
    if (cleared.length) contract.cleanup = { source: 'fixture/clear', sha256: 'a'.repeat(64), objects: ['ORBIT_0'], rules: [{ prefixes: cleared }] };
  }, undefined, undefined, f);
};
type Line = string | [string, Record<string, string | number>];
const sends = (line: Line) => (typeof line === 'string' ? { ...device, args: [line] } : { ...device, args: [line[0]], keywords: line[1] });
/** The same lines as steps and as blocks, each with a check of the last one, and the undos by hand of the lines given by their number from 1. */
const inBothForms = (lines: Line[], ...byHand: Array<[number, Line]>): Array<Record<string, unknown>> => {
  const all = [...lines, 'demo show'], given = (id: (n: number) => string) => (byHand.length ? { cleanup_mode: 'manual', manual_cleanup_blocks: byHand.map(([n, undo]) => ({ step_or_block_id: id(n), call: sends(undo) })) } : {});
  return [draft({ steps: all.map(sends), expects: [{ after: all.length, locator: LOCATOR }], ...given((n) => `step_${n}`) }),
    blocks({ blocks: [...lines.map((line, n) => ({ id: `b${n + 1}`, kind: 'STEP', call: sends(line) })), ...blocks().blocks], block_context: { preconditions: [], causal_links: lines.map((_, n) => ({ from: `b${n + 1}`, to: 'seen', locator: LOCATOR })), responders: [] }, ...given((n) => `b${n}`) })];
};
/** What a look-up answers on the downloaded run of this world. */
const looksUp = async (t: TestContext, w: ReturnType<typeof world>) => {
  const cwd = await mkdtemp(join(tmpdir(), 'check-plan-drafts-')); t.after(() => rm(cwd, { recursive: true, force: true })); await w.download(join(cwd, 'run'));
  return async (tool: typeof contractLookup, ...args: string[]): Promise<string> => { let text = ''; const say = (more: string): void => { text += more; }; assert.equal(await tool(['--run', 'run', ...args], { cwd, out: say, err: say }), 0, text); return text; };
};
const undone = (w: ReturnType<typeof world>, plan: Record<string, unknown>) => w.lower(plan).steps.filter((step) => step.cleanup).map((step) => [step.args[0], step.keywords]);

test('a command that asks on the device goes through the whole check with its prompt and its answer, as a step, as an undo of the program and as an undo by hand', () => {
  const w = askingWorld(), drop: Line = ['demo host drop h1', { prompt: 'sure:' }], asked = [['demo host drop h1', { prompt: 'sure:' }], ['YES', {}]];
  for (const plan of inBothForms(['demo host make h1 v1', drop, 'YES'])) { assert.deepEqual(refusals(w.check(plan)), []); assert.deepEqual(undone(w, plan), []); }
  for (const plan of inBothForms(['demo host make h1 v1'])) { assert.deepEqual(refusals(w.check(plan)), [], 'the program knows from the product what its own undo asks'); assert.deepEqual(undone(w, plan), asked); }
  // What the refusal of an undo by hand asks for is what the plan has here: the prompt on the undo, and right behind it the answer.
  for (const plan of inBothForms(['demo host make h1 v1', 'demo pool add p1 5'], [1, ['demo host drop h1', { prompt: 'sure:', timeout: 60 }]], [1, ['YES', { timeout: 60 }]])) {
    assert.deepEqual(refusals(w.check(plan)), []);
    assert.deepEqual(undone(w, plan), [['no demo pool add p1', {}], ['demo host drop h1', { prompt: 'sure:', timeout: 60 }], ['YES', { timeout: 60 }]]);
  }
  for (const plan of inBothForms(['demo host make h1 v1'], [1, 'demo host drop h1'])) assert.match(w.check(plan).problems[0]!.message, /^this command needs a confirmation on the device: the prompt parameter of the executor is "sure:", and the very next step, on the same object with the same method, holds only the answer "YES"$/);
  // Without the prompt only that is said, and not that the answer is no command.
  for (const plan of inBothForms(['demo host make h1 v1', 'demo host drop h1', 'YES'])) assert.deepEqual(w.check(plan).problems.map((row) => /needs a confirmation/.test(row.message)), [true]);
});

test('behind a prompt that the writer set, a plain word that is no command of the tree is the answer, whatever the product declares; a command stays one there, and what is destructive stays refused', async (t) => {
  const w = askingWorld(), fetch: Line = ['demo fetch f1', { prompt: '(y/n)' }], said = (...lines: Line[]) => inBothForms(lines).map((plan) => w.check(plan).problems.map((row) => row.message));
  for (const lines of [[fetch, 'y'], [fetch, ['y', { prompt: 'again?', timeout: 60 }], 'NO']] as Line[][]) for (const plan of inBothForms(lines)) {
    assert.deepEqual([refusals(w.check(plan)), await w.hub(plan)], [[], []], JSON.stringify(lines));
    assert.deepEqual(undone(w, plan), [['no demo fetch f1', {}]], 'the command that asked is undone, and an answer needs no undo');
    const recipe = w.recipe(w.lower(plan)), read = readWorkbook(coreModel(generateWorkbook(recipe)), recipe);
    assert.ok(read.ok, JSON.stringify(read)); assert.deepEqual(read.executions.slice(0, 2).map((row) => [row.args[0], row.keywords.prompt]), [['demo fetch f1', '(y/n)'], ['y', lines.length > 2 ? 'again?' : undefined]], 'the executor is sent both');
  }
  const unanswered = /^the prompt parameter tells the executor to go on at a question of the device/;
  for (const lines of [[fetch, 'demo show'], [fetch], [fetch, ['y', { prompt: 'again?' }]]] as Line[][]) for (const messages of said(...lines)) assert.deepEqual(messages.map((message) => unanswered.test(message)), [true], messages.join(' | '));
  for (const messages of said(fetch, 'reboot')) assert.ok(messages.some((message) => unanswered.test(message) && message.includes('The next step is "reboot"')) && messages.some((message) => message.startsWith('a destructive command is not sent: /commands/reboot')), messages.join(' | '));
  assert.match(await (await looksUp(t, w))(contractLookup, '--method', 'ORBIT_0.command'), /^# {3}prompt: .*; for a command that asks something on the device: the text of its question, at which the executor goes on\. The very next step, on the same object with the same method, holds the answer$/m, 'the look-up says how a plan answers');
  // The tree has no command of this name, and the contract calls it destructive.
  for (const messages of [...said(fetch, 'poweroff'), ...said('demo fetch f1', 'y')]) assert.match(messages.join(' | '), /^\w+ \((?:poweroff|y)\) is not a complete command of the locked command tree/);
});

/** The commands of a plan that are refused because nobody has given an undo for them. */
const owed = (w: ReturnType<typeof world>, plan: Record<string, unknown>) => w.check(plan).problems.flatMap(({ message }) => /^\w+ \((.*)\): the product gives no undo command for /.exec(message)?.[1] ?? []).sort();
/** The plan is taken, here and at the Hub, or it is refused for these commands and for nothing else. */
const isOwed = async (w: ReturnType<typeof world>, plan: Record<string, unknown>, lines: readonly string[], why?: string) => assert.deepEqual([owed(w, plan), refusals(w.check(plan)).length, lines.length ? [] : await w.hub(plan)], [[...lines].sort(), lines.length, []], why);

test('a command that the product gives no undo for is taken with a rule of the executor that covers it or with the undo that the plan gives, and is refused with neither', async (t) => {
  const w = askingWorld(), all = ['demo host make h1 v1', 'demo tls level h1 v13', 'demo cert bind h1 1', 'demo host start h1'];
  const cleared = askingWorld(['demo host make', 'demo tls', 'demo cert']);
  for (const plan of inBothForms(all)) { await isOwed(cleared, plan, []); assert.deepEqual(undone(cleared, plan).map(([line]) => line), ['demo host stop h1'], 'the executor clears the host and what is set on it'); }
  for (const world of [w, askingWorld(['demo host make'])]) for (const plan of inBothForms(all)) await isOwed(world, plan, ['demo tls level h1 v13', 'demo cert bind h1 1'], 'that a setting goes with its host is guaranteed by no rule');
  for (const plan of inBothForms([...all, 'demo timer 5'])) await isOwed(cleared, plan, ['demo timer 5']);
  for (const plan of inBothForms(all, [2, 'demo tls level h1 v12'], [3, 'demo cert release h1 all'])) {
    assert.deepEqual([refusals(w.check(plan)), await w.hub(plan)], [[], []]);
    assert.deepEqual(undone(w, plan).map(([line]) => line), ['demo host stop h1', 'demo cert release h1 all', 'demo tls level h1 v12', 'demo host drop h1', 'YES'], 'what was set last is undone first, whoever gives the undo');
  }
  // A value has no name: the same command sets it back. A removal is undone by the command that makes the object again, and what was turned off by the one that turns it on, with what the line does not say.
  for (const [line, undo] of [['demo timer 5', 'demo timer 3'], ['demo pool drop p1', 'demo pool make p1 5'], ['demo relay off r1', 'demo relay on r1 5']] as const) for (const plan of inBothForms([line], [1, undo])) assert.deepEqual([refusals(w.check(plan)), await w.hub(plan), undone(w, plan)], [[], [], [[undo, {}]]], line);
  for (const plan of inBothForms(['demo relay on r1 5'])) assert.deepEqual([refusals(w.check(plan)), await w.hub(plan), undone(w, plan)], [[], [], [['demo relay off r1', {}]]], 'the declared opposite takes the first argument alone');
  // An undo by hand that is none for the command is answered with what one has to be, and with what was received.
  for (const [line, undo, accepted] of [['demo cert bind h1 1', 'demo cert release h2 all', 'has "h1" among its arguments and is'], ['demo cert bind h1 1', 'demo cert bind h1 1', 'has "h1" among its arguments and is'], ['demo timer 5', 'demo cert release h2 all', 'has "5" among its arguments, or is this command with another value, and is']] as const) for (const plan of inBothForms(['demo pool add p1 5', line], [2, undo])) {
    const { problems } = w.check(plan);
    assert.deepEqual(problems.map(({ message }) => message.includes(' No rule of the executor clears it either, so the plan has to give one: ') && message.includes(accepted) && message.endsWith(`is the undo of no other command of the plan. Received: ${JSON.stringify(undo)}`)), [true], `${undo}: ${JSON.stringify(problems)}`);
    assert.deepEqual(await w.hub(plan), problems.map((row) => row.message), 'the Hub says the same');
  }
  // An undo by hand that the mode would leave out is told, whatever the mode is.
  for (const mode of ['auto', undefined, 'none']) for (const plan of inBothForms(['demo cert bind h1 1'], [1, 'demo cert release h1 all'])) assert.deepEqual(w.check(JSON.parse(JSON.stringify({ ...plan, cleanup_mode: mode }))).problems.map((row) => [row.pointer, /the 1 entry of manual_cleanup_blocks would not be sent\. Allowed with manual_cleanup_blocks: "manual"$/.test(row.message)]).filter(([pointer]) => pointer === '/cleanup_mode'), [['/cleanup_mode', true]], String(mode));
  for (const plan of inBothForms(['demo cert bind h1 1'], [1, 'demo show'])) assert.deepEqual(w.check(plan).problems.map(({ message }) => message.includes('the product gives no undo command for /commands/demo/cert/bind')), [true], 'a command that only reads undoes nothing');
  for (const plan of inBothForms(['demo cert bind h1 1'], [1, 'demo cert releas h1 all'])) assert.match(w.check(plan).problems[0]!.message, /^the locked \/commands tree does not read this line as a complete command/);
  for (const plan of inBothForms(['demo cert bind h1 1'])) assert.ok(w.check({ ...plan, cleanup_mode: 'manual', manual_cleanup_blocks: [{ step_or_block_id: 'blocks' in plan ? 'b1' : 'step_1', call: { ...device, object: 'client', method: 'shell', args: ['demo cert release h1 all'] } }] }).problems.some(({ message }) => message.includes('the product gives no undo command for /commands/demo/cert/bind')), 'another host undoes nothing here');
  // The look-up says it of the same lines before a plan has them, and names no way to undo what no plan may have.
  const look = await looksUp(t, w), said = async (...lines: string[]) => [...(await look(commandLookup, ...lines.flatMap((line) => ['--check', line]))).matchAll(/ undo: (.*); refs: /g)].map((row) => row[1]!);
  const answers = await said('demo tls level h1 v13', 'demo cert bind h1 1', 'demo timer 5', 'demo pool drop p1', 'no demo key k1 1'), none = /^the product gives none: its rule makes ".*", which the locked command tree does not read as a whole command; (.*) in manual_cleanup_blocks, with cleanup_mode "manual"(, unless the line takes back what the plan has set before)?$/;
  assert.deepEqual(answers.map((answer) => none.exec(answer)?.slice(1)), [...Array.from({ length: 3 }, () => ['a plan has to give its own', undefined]), ['a plan has to give that command with all its arguments', undefined], ['a plan has to give its own', ', unless the line takes back what the plan has set before']]);
  assert.deepEqual(await said('demo host start h1', 'reboot'), ['demo host stop h1', 'none (the contract declares the command destructive: it is not sent, and a plan with it is refused)']);
  assert.match(await look(commandLookup, '--param', 'reboot'), /^# Undo: none; the contract declares the command destructive: it is not sent, and a plan with it is refused\.$/m);
});

test('where the executor clears the object by itself, its undo by hand is sent with its answer and is no undo of what was set on the object', async () => {
  const w = askingWorld(['demo host make']), lines: Line[] = ['demo host make h1 v1', 'demo cert bind h1 1'], drop: Array<[number, Line]> = [[1, ['demo host drop h1', { prompt: 'sure:' }]], [1, 'YES']], sent = [['demo host drop h1', { prompt: 'sure:' }], ['YES', {}]];
  for (const plan of inBothForms(lines, [2, 'demo cert release h1 all'])) assert.deepEqual([refusals(w.check(plan)), undone(w, plan)], [[], [['demo cert release h1 all', {}]]]);
  for (const plan of inBothForms(lines, ...drop, [2, 'demo cert release h1 all'])) assert.deepEqual([refusals(w.check(plan)), undone(w, plan)], [[], [['demo cert release h1 all', {}], ...sent]]);
  for (const plan of inBothForms(lines, ...drop.map(([, line]): [number, Line] => [2, line]))) assert.deepEqual(w.check(plan).problems.map(({ message }) => /^the product gives no undo command for (\S+): .* Received: "demo host drop h1"$/.exec(message)?.[1]), ['/commands/demo/cert/bind'], 'it undoes the host, and is no undo of what was set on it');
  // So is one under another name than that of the command: it was sent, and then refused as one too many.
  const keys = askingWorld(['demo key']);
  for (const plan of inBothForms(['demo key import k1 1', 'demo key activate k1 1'], [2, 'no demo key k1 1'])) assert.deepEqual([refusals(keys.check(plan)), await keys.hub(plan), undone(keys, plan)], [[], [], [['no demo key k1 1', {}]]]);
  // One that undoes nothing is left out, and its answer with it.
  for (const plan of inBothForms(['demo pool add p1 5', 'demo show'], [2, ['demo host drop h1', { prompt: 'sure:' }]], [2, 'YES'])) assert.deepEqual([refusals(w.check(plan)), undone(w, plan)], [[], [['no demo pool add p1', {}]]]);
});

test('what the plan sets on an object is owed an undo, also where the plan makes the object and takes it back', async () => {
  const w = askingWorld(), drop: Line = ['demo host drop h1', { prompt: 'sure:' }];
  for (const plan of [...inBothForms(['demo host make h1 v1', 'demo cert bind h1 1', drop, 'YES']), ...inBothForms(['demo host make h1 v1', 'demo cert bind h1 1', 'demo host make h1 v2', drop, 'YES'])]) await isOwed(w, plan, ['demo cert bind h1 1'], 'whether the setting is gone with the object is not known');
  for (const plan of inBothForms(['demo host make h1 v1', 'demo cert bind h1 1', drop, 'YES'], [2, 'demo cert release h1 all'])) assert.deepEqual([refusals(w.check(plan)), await w.hub(plan), undone(w, plan)], [[], [], [['demo cert release h1 all', {}]]]);
  // On the host that is made again, the certificate of another number is another one.
  for (const plan of inBothForms(['demo host make h1 v1', 'demo cert bind h1 1', drop, 'YES', 'demo host make h1 v1', 'demo cert bind h1 2', 'demo tls level h1 v13'])) { await isOwed(askingWorld(['demo host make', 'demo tls', 'demo cert']), plan, []); await isOwed(w, plan, ['demo cert bind h1 1', 'demo cert bind h1 2', 'demo tls level h1 v13']); }
  // A number is no object: a timer of 5 has nothing to do with a host of the name 5.
  for (const [byHand, lines] of [[[[2, 'demo timer 3']], []], [[], ['demo timer 5']]] as Array<[Array<[number, Line]>, string[]]>) for (const plan of inBothForms(['demo host make 5 v1', 'demo timer 5', ['demo host drop 5', { prompt: 'sure:' }], 'YES'], ...byHand)) { await isOwed(w, plan, lines); if (!lines.length) assert.deepEqual(undone(w, plan), [['demo timer 3', {}]]); }
  for (const [lines, stays, why] of [
    [['demo host make h1 v1', 'demo host start h1', 'demo cert bind h1 1', 'demo host stop h1'], ['demo cert bind h1 1'], 'the undo at the end is that of the host'], [['demo host make h1 v1', 'demo cert bind h2 1', drop, 'YES'], ['demo cert bind h2 1'], 'it is about another one'],
  ] as Array<[Line[], string[], string]>) for (const plan of inBothForms(lines)) await isOwed(w, plan, stays, why);
});

test('a removal has another name than the command that made the thing: it takes back what the plan made before, and what the plan did not make needs an undo by hand', async () => {
  const w = askingWorld(), drop: Line = ['demo host drop h1', { prompt: 'sure:' }];
  for (const plan of inBothForms(['demo key import k1 1', 'no demo key k1 1'])) await isOwed(w, plan, []);
  for (const plan of inBothForms(['demo host make k1 v1', 'demo key import k1 1', 'demo key activate k1 1', 'no demo key k1 1', 'demo key import k1 2'])) { await isOwed(askingWorld(['demo host make', 'demo key']), plan, []); await isOwed(w, plan, ['demo key import k1 2']); }
  for (const [lines, owes] of [[['no demo key k1 1'], ['no demo key k1 1']], [['demo key import k2 1', 'no demo key k1 1'], ['demo key import k2 1', 'no demo key k1 1']], [['demo cert bind h1 1', drop, 'YES'], ['demo cert bind h1 1', 'demo host drop h1']]] as Array<[Line[], string[]]>) for (const plan of inBothForms(lines)) {
    await isOwed(w, plan, owes);
    for (const { message } of w.check(plan).problems) assert.ok(message.includes(/\((?:no demo key|demo host drop)/.test(message) ? '. The program finds no command of the plan before this line that it takes back, and knows none that made what it names; ' : '. No rule of the executor clears it either, so ') && /[Ss]o the plan has to give one: write/.test(message), message);
  }
  for (const plan of inBothForms(['no demo key k1 1'], [1, 'demo key import k1 1'])) assert.deepEqual([refusals(w.check(plan)), await w.hub(plan), undone(w, plan)], [[], [], [['demo key import k1 1', {}]]]);
  for (const plan of inBothForms(['demo key import k1 1', 'no demo key k1 1', 'no demo key k1 1'])) assert.equal(refusals(w.check(plan)).length, 1, 'the second takes away what the plan did not make');
});

test('an undo by hand is the one that the product names, or it is about the same thing, also where the executor clears what begins like it', async () => {
  const w = askingWorld(), cleared = askingWorld(['demo pool make']);
  for (const [world, line, undo, taken] of [
    [w, 'demo pool drop p1', 'demo pool make p1 5', true], [w, 'demo pool drop p1', 'demo cert release p1 all', false], [cleared, 'demo pool drop p1', 'demo pool make p1 5', true],
    [w, 'demo limit 1024 v1', 'demo limit 2048 v1', true], [w, 'demo limit 1024 v1', 'demo limit 2048 v2', false], [w, 'demo tls level h1 v13', 'demo tls level h1 v12', true], [w, 'demo tls level h1 v13', 'demo tls level h2 v12', false],
  ] as const) for (const plan of inBothForms([line], [1, undo])) {
    const problems = refusals(world.check(plan)); assert.deepEqual([problems.length === 0, (await world.hub(plan)).length === 0], [taken, taken], `${line} | ${undo}: ${problems.join()}`);
    if (taken) assert.deepEqual(undone(world, plan), [[undo, {}]]);
  }
});

test('a command that the plan repeats is owed one undo, and with another number or text it is another command', async () => {
  const w = askingWorld();
  for (const [lines, byHand, owes] of [[['demo timer 5', 'demo timer 5'], [], ['demo timer 5']], [['demo timer 5', 'demo timer 5'], [[2, 'demo timer 3']], []], [['demo cert bind h1 1', 'demo cert bind h1 1'], [[2, 'demo cert release h1 all']], []],
    [['demo timer 5', 'demo timer 7'], [[2, 'demo timer 3']], ['demo timer 5']], [['demo timer 5', 'demo timer 7'], [[2, 'demo timer 5'], [1, 'demo timer 3']], []], [['demo tls level h2 v12', 'demo tls level h2 v13'], [], ['demo tls level h2 v12', 'demo tls level h2 v13']],
    [['demo tls level h2 v13', 'demo timer 5'], [[1, 'demo tls level h2 v12']], ['demo timer 5']]] as Array<[string[], Array<[number, Line]>, string[]]>) for (const plan of inBothForms(lines, ...byHand)) await isOwed(w, plan, owes, `${lines.join(' | ')} || ${JSON.stringify(byHand)}`);
});
