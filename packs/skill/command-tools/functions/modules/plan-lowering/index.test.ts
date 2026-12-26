import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOST_WIDTH_LINE, hostFileTexts } from './host-file.ts';
import { BASE_IR_SCHEMA, assertNoLoweredLiterals, deriveInverseCommand, lowerPlanIr as lowerWhole, specializePlanIrSchema, writtenPlaces, type PlanLoweringContext, type WrittenPlace } from './index.ts';

/** A lowered plan without the steps that widen a terminal, and its positions without them: what every test but the one of those steps looks at. */
function lowerPlanIr(ir: unknown, context: PlanLoweringContext): ReturnType<typeof lowerWhole> {
  const lowered = lowerWhole(ir, context), data = lowered.ok ? lowered.payload.slots?.plan[0]?.data as Record<string, any> | undefined : undefined;
  if (!data) return lowered;
  const widens = (call: any): boolean => call?.args?.[0] === HOST_WIDTH_LINE, at = (data.steps as any[]).flatMap((step, n) => (widens(step) ? [n + 1] : []));
  for (const row of data.recomposition?.rebindings ?? []) row.slot = row.slot.replace(/^\/(steps|blocks)\/(\d+)\//, (_: string, kind: string, n: string) => `/${kind}/${Number(n) - (data[kind] as any[]).slice(0, Number(n)).filter((item) => widens(item.call ?? item)).length}/`);
  data.steps = data.steps.filter((step: any) => !widens(step));
  data.blocks = data.blocks.filter((block: any) => !widens(block.call));
  for (const row of [...data.expects, ...(data.execution_requirements ?? [])]) row.after -= at.filter((n) => n <= row.after).length;
  return lowered;
}

const ROOT = 'a'.repeat(64);
const QUOTE_REF = `src:${'b'.repeat(64)}/kityminder@1/n/e1`;

function ctx(overrides: Partial<PlanLoweringContext> = {}): PlanLoweringContext {
  return {
    knowledgeRoot: ROOT,
    profileBed: 'bed-a',
    profile: {
      bed: 'bed-a',
      seats: [{ object: 'seat0', device: 'dut0', ordinal: 0 }, { object: 'seat1', device: 'dut1', ordinal: 1 }],
      allowed: [
        { object: 'seat0', method: 'command', parameters: { cli: 'device_cli' } },
        { object: 'host0', method: 'shell', parameters: { script: 'host_shell' } },
        { object: 'seat0', method: 'assert_contains', parameters: { text: 'literal_assertion' } },
      ],
    },
    bed: {
      name: 'bed-a',
      devices: [
        { name: 'dut0', type: 'load-balancer', ipv4: [{ family: 'ipv4', address: '192.0.2.10', value: 0xc000020an, prefix: 26, subnet: '192.0.2.0/26' }, { family: 'ipv4', address: '192.0.2.74', value: 0xc000024an, prefix: 26, subnet: '192.0.2.64/26' }], ipv6: [] },
        { name: 'client0', type: 'client', ipv4: [{ family: 'ipv4', address: '192.0.2.80', value: 0xc0000250n, prefix: 26, subnet: '192.0.2.64/26' }], ipv6: [] },
        { name: 'server0', type: 'server', ipv4: [{ family: 'ipv4', address: '192.0.2.90', value: 0xc000025an, prefix: 26, subnet: '192.0.2.64/26' }], ipv6: [] },
      ],
      services: [{ host: 'server0', ip: '192.0.2.90', proto: 'tcp', port: 80 }],
    },
    knowledgeTexts: new Map([[QUOTE_REF, 'line1\n健康检查设置成功\nline3'], [`tree:${ROOT}/m@1`, 'alpha\nbeta gamma\nomega']]),
    atoms: [{ atom_id: 'a4', reference: QUOTE_REF, text: '健康检查设置成功' }],
    recomposition: { receipt: `rec:${'c'.repeat(64)}`, case_id: 'case-1', expected_slots: ['e1'] },
    policy: {
      read_only: ['/commands/show'],
      inverse_rules: [{ source_prefix: '/commands/widget/health', inverse_prefix: '/commands/no/widget/health', leading_parameters: 1 }],
      inverse_alternatives: [['on', 'off']],
    },
    runnerCleanup: { objects: ['seat0'], rules: [{ prefixes: ['widget pool'] }] },
    ...overrides,
  };
}

test('lowering reports every block assertion missing its own quote locator without borrowing the adjacent one', () => {
  const assertion = { id: 'row', output: 'read', op: 'found', expectation: 'e1', criterion: 'c1', literal: '设置成功' };
  const result = lowerPlanIr({
    schema: 'plan-ir@1', item: 'i', handling: 'handled',
    blocks: [
      { id: 'first', kind: 'OBSERVE_ASSERT', assertions: [assertion, { ...assertion, locator: { atom_id: 'a4' } }] },
      { id: 'second', kind: 'OBSERVE_ASSERT', assertions: [{ ...assertion, locator: null }, assertion] },
    ],
  }, ctx());
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.deepEqual(result.problems.map(p => [p.code, p.pointer]), [
    ['invalid_ir', '/blocks/0/assertions/0/locator'],
    ['invalid_ir', '/blocks/1/assertions/0/locator'],
    ['invalid_ir', '/blocks/1/assertions/1/locator'],
  ]);
});

test('flat expectations also require an object locator before looking up a source', () => {
  const result = lowerPlanIr({
    schema: 'plan-ir@1', item: 'i', handling: 'handled',
    steps: [{ id: 'read', object: 'seat0', method: 'command', args: ['show widget'], keywords: {} }],
    expects: [{ after: 1, text: '设置成功' }, { after: 1, locator: 'a4' }, { after: 1, locator: ['a4'] },
      { after: 1, locator: { atom_id: 'missing' } }, { after: 1, locator: { reference: QUOTE_REF, line_range: [2, 2] } }],
  }, ctx());
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.deepEqual(result.problems.map(p => [p.code, p.pointer]), [
    ['invalid_ir', '/expects/0/locator'],
    ['invalid_ir', '/expects/1/locator'],
    ['invalid_ir', '/expects/2/locator'],
    ['quote_source_absent', '/expects/3/locator'],
  ]);
});

test('an assertion quotes the whole sentence of the case: the part its locator picks is what it looks for, and a passage of the manual is quoted as it is picked', () => {
  const locator = { atom_id: 'a4', span: [4, 8] }, sentence = { reference: QUOTE_REF, text: '健康检查设置成功' };
  const out = lowerPlanIr({ schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't', slot_bindings: [{ slot: 'e1', assertions: ['row'] }],
    blocks: [{ id: 'read', kind: 'OBSERVE_ASSERT', output: 'read', call: { object: 'seat0', method: 'command', args: ['show widget'], keywords: {} }, locator: { reference: `tree:${ROOT}/m@1`, line_range: [2, 2], span: [0, 4] },
      assertions: [{ id: 'row', op: 'found', locator }, { id: 'value', op: 'found', literal: '192.0.2.200', locator }] }],
    criteria: [{ id: 'c1', locator }] }, ctx());
  assert.ok(out.ok, JSON.stringify(out));
  const { blocks: [block], criteria } = out.payload.slots!.plan[0]!.data as any;
  assert.deepEqual(block.assertions.map((row: any) => [row.literal, row.quote]), [['设置成功', sentence], ['192.0.2.200', sentence]]);
  assert.deepEqual([criteria[0].quote, block.quote.text], [sentence, 'beta']);
});

test('of a cell with several sentences a check quotes the one that its locator names or picks, also where another one has the same words', () => {
  const first = '[check1]访问成功\n', second = '[check2]访问成功\n', third = '[check3]访问成功', cell = first + second + third, atom = (atom_id: string, text: string) => ({ atom_id, reference: QUOTE_REF, text });
  const own = ctx({ knowledgeTexts: new Map([[QUOTE_REF, cell]]), atoms: [atom('a6', first), atom('a7', second), atom('a8', third)] }), step = { object: 'seat0', method: 'command', args: ['show widget'], keywords: {} };
  const locators = [{ atom_id: 'a7', span: [8, 12] }, { atom_id: 'a8', span: [8, 12] }, { reference: QUOTE_REF, span: [cell.length - 4, cell.length] }, { reference: QUOTE_REF, line_range: [2, 2], span: [8, 12] }, { reference: QUOTE_REF, line_range: [1, 1] }, { atom_id: 'a6' }];
  const flat = lowerPlanIr({ schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't', steps: [step], expects: locators.map((locator) => ({ after: 1, locator })) }, own);
  assert.ok(flat.ok, JSON.stringify(flat));
  const said = (rows: any[]) => rows.map((row) => [row.quote.text, row.text]);
  assert.deepEqual(said((flat.payload.slots!.plan[0]!.data as any).expects), [[second, '访问成功'], [third, '访问成功'], [third, '访问成功'], [second, '访问成功'], [first, '[check1]访问成功'], [first, '[check1]访问成功']]);
  const blocks = lowerPlanIr({ schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't', blocks: [{ id: 'read', kind: 'OBSERVE_ASSERT', output: 'read', call: step, assertions: [{ id: 'row', op: 'found', locator: { atom_id: 'a6' } }] },
    { id: 'again', kind: 'EXPECT_FROM', output: 'read', expected_from: 'kept', op: 'found', locator: { reference: QUOTE_REF, line_range: [2, 2] } }] }, own);
  assert.ok(blocks.ok, JSON.stringify(blocks));
  assert.equal((blocks.payload.slots!.plan[0]!.data as any).blocks[1].quote.text, second, 'a block that is a check itself quotes the whole sentence as well');
});

test('specializePlanIrSchema narrows call oneOf and closed enums per run', () => {
  const s = specializePlanIrSchema(BASE_IR_SCHEMA as Record<string, unknown>, ctx().profile!, {
    enabled: [{ object: 'seat0', method: 'command', parameters: [{ name: 'cli', kind: 'positional_only', required: true }] }],
    block_model: { operators: [{ op: 'abs_found' }, { op: 'not_found' }], relations: ['same', 'differs'], cell_table_formats: ['delimited', 'key_value'] },
  });
  const callVariants = ((s.$defs as any).call.oneOf as any[]).map((v) => `${v.properties.object.const}.${v.properties.method.const}`);
  assert.deepEqual(callVariants, ['seat0.command', 'host0.shell', 'seat0.assert_contains']);
  assert.deepEqual((s.properties as any).blocks.items.properties.assertions.items.properties.op.enum, ['abs_found', 'not_found']);
  assert.deepEqual((s.properties as any).blocks.items.properties.relation.enum, ['same', 'differs']);
});

test('assertNoLoweredLiterals rejects RFC 3849 literals, bed IPs, runtime fields, quote.text, and a cleanup field of a step', () => {
  const c = ctx();
  const base = { schema: 'plan-ir@1', item: 'i1', handling: 'handled', text: 'plan', steps: [{ object: 'seat0', method: 'command', args: ['widget vip 2001:0DB8::1'], keywords: {} }], expects: [] };
  assert.deepEqual(assertNoLoweredLiterals({ ...base, bucket: 'bed-a', scope_root: ROOT, steps: [{ object: 'seat0', method: 'command', args: ['widget vip 192.0.2.10'], keywords: {} }], expects: [{ after: 1, quote: { reference: QUOTE_REF, text: 'x' }, locator: { atom_id: 'a4' } }] }, { bed: c.bed }).map((p) => p.code).sort(),
    ['forbidden_bed_literal', 'forbidden_quote_literal', 'forbidden_runtime_metadata', 'forbidden_runtime_metadata']);
  assert.ok(assertNoLoweredLiterals(base, { bed: c.bed }).some((p) => p.code === 'forbidden_rfc3849_literal'));
  const manualCleanupProblems = assertNoLoweredLiterals({ schema: 'plan-ir@1', item: 'i1', handling: 'handled', text: 'm', cleanup_mode: 'auto', steps: [{ object: 'seat0', method: 'command', args: ['widget health pool1 5'], keywords: {}, cleanup: true }], expects: [] });
  assert.deepEqual(manualCleanupProblems.map((p) => [p.code, p.message]), [['forbidden_manual_cleanup', 'cleanup_mode is auto/none; omit per-step cleanup fields']]);
});

test('a slot names an expectation by its place or by its id; numbers that are all places are places, though the ids are numbers that no longer agree with them', () => {
  const step = { object: 'seat0', method: 'command', args: ['show widget'], keywords: {} }, of = (ids: Array<string | undefined>, assertions: string[]) => {
    const out = lowerPlanIr({ schema: 'plan-ir@1', item: 'doc:1', handling: 'handled', text: 'x', slot_bindings: [{ slot: 'e1', assertions }], steps: [step], expects: ids.map((id) => ({ ...(id === undefined ? {} : { id }), after: 1, locator: { reference: QUOTE_REF, line_range: [2, 2], span: [0, 4] } })) }, ctx());
    assert.ok(out.ok, JSON.stringify(out));
    return (out.payload.slots!.plan[0]!.data as { recomposition: { slots: Array<{ assertions: string[] }> } }).recomposition.slots[0]!.assertions;
  };
  assert.deepEqual(of(['1', '3', '4'], ['2', '3']), ['2', '3'], 'the second of four expectations was taken out, and the slot counts what is left');
  assert.deepEqual(of(['1', '3', '4'], ['3', '4']), ['2', '3'], 'a number that is no place is an id');
  assert.deepEqual(of(['1', '3', '4'], ['1', '3']), ['1', '2'], 'and so are numbers that are all ids');
  assert.deepEqual(of(['ready', undefined, 'gone'], ['ready', '2', 'gone']), ['1', '2', '3']);
});

test('lowerPlanIr resolves symbolic subnets, verbatim locators, auto reverse/paired cleanup, manual flags, and missing gaps', () => {
  const ir = {
    schema: 'plan-ir@1',
    item: 'doc:1',
    handling: 'handled',
    text: 'lowered case',
    address_bindings: {
      client: { role: 'client_host', family: 'ipv4' },
      vip: { role: 'dut_interface', family: 'ipv4', same_subnet_as: 'client', author_case_literal: '198.51.100.10' },
      backend: { role: 'backend_server', family: 'ipv4', same_subnet_as: 'client' },
    },
    slot_bindings: [{ slot: 'e1', assertions: ['e1'] }],
    steps: [
      { object: 'seat0', method: 'command', args: ['widget pool add p1'], keywords: {}, author_step_refs: ['a1'] },
      { object: 'seat0', method: 'command', args: ['widget health p1 5'], keywords: {}, author_step_refs: ['a2'] },
      { object: 'seat0', method: 'command', args: ['widget feature on ${addr:vip}'], keywords: {}, author_step_refs: ['a3'] },
      { object: 'host0', method: 'shell', args: ['curl http://${addr:backend}:80'], keywords: {} },
    ],
    expects: [
      { after: 4, locator: { reference: QUOTE_REF, line_range: [2, 2], span: [0, 4] } },
    ],
  };
  const out = lowerPlanIr(ir, ctx());
  assert.equal(out.ok, true, JSON.stringify(out));
  if (!out.ok) return;
  const plan = out.payload.slots!.plan[0];
  const data = plan.data as any;
  assert.equal(data.bucket, 'bed-a');
  assert.deepEqual(data.replacements, [{ case: '198.51.100.10', bed: '192.0.2.74' }]);
  assert.equal(data.steps[2].args[0], 'widget feature on 192.0.2.74');
  assert.equal(data.steps[3].args[0], 'curl http://192.0.2.90:80');
  // Cleanup in reverse order: paired 'on'->'off' (not skipped even if runner), inverse rule for health; 'widget pool' is runner-covered and skipped.
  assert.deepEqual(data.steps.slice(4).map((s: any) => s.args[0]), ['widget feature off 192.0.2.74', 'no widget health p1']);
  assert.deepEqual([data.expects[0].text, data.expects[0].quote, plan.quotes], ['健康检查', { reference: QUOTE_REF, text: '健康检查设置成功' }, [{ reference: QUOTE_REF, text: '健康检查设置成功' }]]);
  assert.equal(data.recomposition.case_id, 'case-1');

  // Missing IPv6 candidate fails closed explicitly.
  const noV6 = lowerPlanIr({ schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't', address_bindings: { v6: { role: 'dut_interface', family: 'ipv6' } }, steps: [], expects: [] }, ctx());
  assert.equal(noV6.ok, false);
  assert.equal(noV6.problems[0]?.code, 'address_binding_unresolved');

  // An undo by hand is sent where no rule gives one.
  const manual = lowerPlanIr({ schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't', cleanup_mode: 'manual', steps: [{ id: 'custom1', object: 'seat0', method: 'command', args: ['widget custom-thing'], keywords: {} }], expects: [{ after: 1, locator: { atom_id: 'a4' } }], manual_cleanup_blocks: [{ step_or_block_id: 'custom1', call: { object: 'seat0', method: 'command', args: ['clear custom-thing'], keywords: {} }, reason: '无规则覆盖', rationale: '手工清除' }] }, ctx());
  assert.deepEqual(manual.ok && (manual.payload.slots!.plan[0].data as any).steps.map((s: any) => s.args[0]), ['widget custom-thing', 'clear custom-thing']);
  const cSvc = ctx();
  cSvc.bed!.services.unshift({ host: 'client0', ip: '192.0.2.80', proto: 'tcp', port: 9000 });
  const srvPick = lowerPlanIr({ schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't', address_bindings: { s: { role: 'backend_server', family: 'ipv4' } }, steps: [{ object: 'host0', method: 'shell', args: ['echo ${addr:s}'], keywords: {} }], expects: [{ after: 1, locator: { atom_id: 'a4' } }] }, cSvc);
  assert.equal(srvPick.ok && (srvPick.payload.slots!.plan[0].data as any).steps[0].args[0], 'echo 192.0.2.90');
  assert.equal(deriveInverseCommand('show widget health', ctx().policy), null);
});

test('service-qualified backend_server tracks migration, port/transport swaps, subnet inheritance, and order invariance', () => {
  const mkIface = (address: string, value: bigint, subnet = '192.0.2.64/26') => ({
    family: 'ipv4' as const,
    address,
    value,
    prefix: 26,
    subnet,
  });
  const baseBed = (
    ifacesA: Array<ReturnType<typeof mkIface>>,
    ifacesB: Array<ReturnType<typeof mkIface>>,
    services: Array<{ host: string; ip: string; proto: string; port: number }>,
  ) => ({
    name: 'bed-svc',
    devices: [
      { name: 'dut0', type: 'load-balancer', ipv4: [mkIface('192.0.2.10', 0xc000020an, '192.0.2.0/26'), mkIface('192.0.2.74', 0xc000024an, '192.0.2.64/26')], ipv6: [] },
      { name: 'server0', type: 'server', ipv4: ifacesA, ipv6: [] },
      { name: 'server1', type: 'server', ipv4: ifacesB, ipv6: [] },
    ],
    services,
  });
  const lowerTarget = (
    bed: ReturnType<typeof baseBed>,
    service: { proto: 'tcp' | 'udp'; port: number },
    extra: Record<string, unknown> = {},
  ) => {
    const out = lowerPlanIr(
      {
        schema: 'plan-ir@1',
        item: 'svc-case',
        handling: 'handled',
        text: 'service lookup',
        address_bindings: {
          backend: { role: 'backend_server', family: 'ipv4', service, ...extra },
          vip: { role: 'dut_interface', family: 'ipv4', same_subnet_as: 'backend' },
        },
        steps: [{ object: 'host0', method: 'shell', args: ['probe ${addr:backend} via ${addr:vip}'], keywords: {} }],
        expects: [{ after: 1, locator: { atom_id: 'a4' } }],
      },
      ctx({ profileBed: 'bed-svc', bed }),
    );
    assert.equal(out.ok, true, JSON.stringify(out));
    if (!out.ok) throw new Error('expected ok');
    return (out.payload.slots!.plan[0].data as any).steps[0].args[0] as string;
  };

  // Service migration across backend hosts (and subnets inherited from matched interface).
  const ifA = [mkIface('192.0.2.20', 0xc0000214n, '192.0.2.0/26')];
  const ifB = [mkIface('192.0.2.90', 0xc000025an, '192.0.2.64/26')];
  assert.equal(
    lowerTarget(baseBed(ifA, ifB, [{ host: 'server0', ip: '192.0.2.20', proto: 'tcp', port: 80 }]), { proto: 'tcp', port: 80 }),
    'probe 192.0.2.20 via 192.0.2.10',
  );
  assert.equal(
    lowerTarget(baseBed(ifA, ifB, [{ host: 'server1', ip: '192.0.2.90', proto: 'tcp', port: 80 }]), { proto: 'tcp', port: 80 }),
    'probe 192.0.2.90 via 192.0.2.74',
  );

  // TCP port swap (80 <-> 8080) on the same multi-homed server.
  const dualIf = [mkIface('192.0.2.90', 0xc000025an), mkIface('192.0.2.91', 0xc000025bn)];
  const portA = [
    { host: 'server0', ip: '192.0.2.90', proto: 'tcp', port: 80 },
    { host: 'server0', ip: '192.0.2.91', proto: 'tcp', port: 8080 },
  ];
  const portB = [
    { host: 'server0', ip: '192.0.2.91', proto: 'tcp', port: 80 },
    { host: 'server0', ip: '192.0.2.90', proto: 'tcp', port: 8080 },
  ];
  assert.equal(lowerTarget(baseBed(dualIf, [], portA), { proto: 'tcp', port: 80 }, { device: 'server0' }), 'probe 192.0.2.90 via 192.0.2.74');
  assert.equal(lowerTarget(baseBed(dualIf, [], portB), { proto: 'tcp', port: 80 }, { device: 'server0' }), 'probe 192.0.2.91 via 192.0.2.74');
  assert.equal(lowerTarget(baseBed(dualIf, [], portA), { proto: 'tcp', port: 8080 }, { device: 'server0' }), 'probe 192.0.2.91 via 192.0.2.74');
  assert.equal(lowerTarget(baseBed(dualIf, [], portB), { proto: 'tcp', port: 8080 }, { device: 'server0' }), 'probe 192.0.2.90 via 192.0.2.74');

  // Transport swap (tcp <-> udp) on the same port.
  const protoA = [
    { host: 'server0', ip: '192.0.2.90', proto: 'tcp', port: 5353 },
    { host: 'server0', ip: '192.0.2.91', proto: 'udp', port: 5353 },
  ];
  const protoB = [
    { host: 'server0', ip: '192.0.2.91', proto: 'tcp', port: 5353 },
    { host: 'server0', ip: '192.0.2.90', proto: 'udp', port: 5353 },
  ];
  assert.equal(lowerTarget(baseBed(dualIf, [], protoA), { proto: 'udp', port: 5353 }, { device: 'server0' }), 'probe 192.0.2.91 via 192.0.2.74');
  assert.equal(lowerTarget(baseBed(dualIf, [], protoB), { proto: 'udp', port: 5353 }, { device: 'server0' }), 'probe 192.0.2.90 via 192.0.2.74');

  // Interface and service array order reversal invariance.
  const reversed = lowerTarget(baseBed([...dualIf].reverse(), [], [...portB].reverse()), { proto: 'tcp', port: 80 }, { device: 'server0' });
  assert.equal(reversed, 'probe 192.0.2.91 via 192.0.2.74');

  // IPv6 numeric matching & duplicate endpoint deduplication across alternate spellings.
  const v6Bed = {
    name: 'bed-v6',
    devices: [{
      name: 'server0',
      type: 'server',
      ipv4: [],
      ipv6: [
        { family: 'ipv6' as const, address: '2001:db8::3', value: 0x20010db8000000000000000000000003n, prefix: 64, subnet: '2001:db8::/64' },
        { family: 'ipv6' as const, address: '2001:db8::7', value: 0x20010db8000000000000000000000007n, prefix: 64, subnet: '2001:db8::/64' },
      ],
    }],
    services: [
      { host: 'server0', ip: '2001:0db8::7', proto: 'tcp', port: 443 },
      { host: 'server0', ip: '2001:db8:0:0::7', proto: 'tcp', port: 443 },
    ],
  };
  const v6Out = lowerPlanIr(
    {
      schema: 'plan-ir@1',
      item: 'v6',
      handling: 'handled',
      text: 'v6 service',
      address_bindings: { target: { role: 'backend_server', family: 'ipv6', service: { proto: 'tcp', port: 443 } } },
      steps: [{ object: 'host0', method: 'shell', args: ['curl https://[${addr:target}]:443'], keywords: {} }],
      expects: [{ after: 1, locator: { atom_id: 'a4' } }],
    },
    ctx({ profileBed: 'bed-v6', bed: v6Bed }),
  );
  assert.equal(v6Out.ok, true, JSON.stringify(v6Out));
  if (v6Out.ok) assert.equal((v6Out.payload.slots!.plan[0].data as any).steps[0].args[0], 'curl https://[2001:db8::7]:443');
});

test('service-qualified boundaries fail closed cleanly without bogus undeclared-placeholder errors', () => {
  const multiBed = {
    name: 'bed-bound',
    devices: [
      { name: 'client0', type: 'client', ipv4: [{ family: 'ipv4' as const, address: '192.0.2.80', value: 0xc0000250n, prefix: 26, subnet: '192.0.2.64/26' }], ipv6: [] },
      { name: 'server0', type: 'server', ipv4: [{ family: 'ipv4' as const, address: '192.0.2.90', value: 0xc000025an, prefix: 26, subnet: '192.0.2.64/26' }], ipv6: [] },
      { name: 'server1', type: 'server', ipv4: [{ family: 'ipv4' as const, address: '192.0.2.91', value: 0xc000025bn, prefix: 26, subnet: '192.0.2.64/26' }], ipv6: [] },
    ],
    services: [
      { host: 'server0', ip: '192.0.2.90', proto: 'tcp', port: 80 },
      { host: 'server1', ip: '192.0.2.91', proto: 'tcp', port: 80 },
      { host: 'server0', ip: '192.0.2.90', proto: 'tcp', port: 8080 },
      { host: 'server0', ip: '192.0.2.90', proto: 'tcp', port: 8080 },
      { host: 'client0', ip: '192.0.2.80', proto: 'tcp', port: 9090 },
      { host: 'server0', ip: '192.0.2.99', proto: 'tcp', port: 9091 },
    ],
  };
  const c = ctx({ profileBed: 'bed-bound', bed: multiBed });

  // 0 matching services: single problem at /address_bindings/target/service, no duplicate undeclared error on /steps/0/args/0.
  const zero = lowerPlanIr(
    {
      schema: 'plan-ir@1',
      item: 'b0',
      handling: 'handled',
      text: 'missing service',
      address_bindings: { target: { role: 'backend_server', family: 'ipv4', service: { proto: 'udp', port: 9999 } } },
      steps: [{ object: 'host0', method: 'shell', args: ['echo ${addr:target}'], keywords: {} }],
      expects: [{ after: 1, locator: { atom_id: 'a4' } }],
    },
    c,
  );
  assert.equal(zero.ok, false);
  if (!zero.ok) {
    assert.equal(zero.problems.length, 1, JSON.stringify(zero.problems));
    assert.equal(zero.problems[0]?.code, 'address_binding_unresolved');
    assert.equal(zero.problems[0]?.pointer, '/address_bindings/target/service');
  }

  // 2 distinct endpoints: ambiguous -> rejected with single problem at /address_bindings/target/service.
  const ambig = lowerPlanIr(
    {
      schema: 'plan-ir@1',
      item: 'b2',
      handling: 'handled',
      text: 'ambiguous service',
      address_bindings: { target: { role: 'backend_server', family: 'ipv4', service: { proto: 'tcp', port: 80 } } },
      steps: [{ object: 'host0', method: 'shell', args: ['echo ${addr:target}'], keywords: {} }],
      expects: [{ after: 1, locator: { atom_id: 'a4' } }],
    },
    c,
  );
  assert.equal(ambig.ok, false);
  if (!ambig.ok) {
    assert.equal(ambig.problems.length, 1, JSON.stringify(ambig.problems));
    assert.equal(ambig.problems[0]?.code, 'address_binding_unresolved');
    assert.equal(ambig.problems[0]?.pointer, '/address_bindings/target/service');
    assert.ok(ambig.problems[0]?.message.includes('192.0.2.90') && ambig.problems[0]?.message.includes('192.0.2.91'));
  }

  // Disambiguated by exclude_seats -> resolves uniquely.
  const disambig = lowerPlanIr(
    {
      schema: 'plan-ir@1',
      item: 'b2-ok',
      handling: 'handled',
      text: 'disambiguated',
      address_bindings: { target: { role: 'backend_server', family: 'ipv4', exclude_seats: ['server0'], service: { proto: 'tcp', port: 80 } } },
      steps: [{ object: 'host0', method: 'shell', args: ['echo ${addr:target}'], keywords: {} }],
      expects: [{ after: 1, locator: { atom_id: 'a4' } }],
    },
    c,
  );
  assert.equal(disambig.ok, true);
  if (disambig.ok) assert.equal((disambig.payload.slots!.plan[0].data as any).steps[0].args[0], 'echo 192.0.2.91');

  // Duplicate registration of the same endpoint (tcp/8080 on server0) counts once and resolves.
  const dup = lowerPlanIr(
    {
      schema: 'plan-ir@1',
      item: 'b-dup',
      handling: 'handled',
      text: 'duplicate rows',
      address_bindings: { target: { role: 'backend_server', family: 'ipv4', service: { proto: 'tcp', port: 8080 } } },
      steps: [{ object: 'host0', method: 'shell', args: ['echo ${addr:target}'], keywords: {} }],
      expects: [{ after: 1, locator: { atom_id: 'a4' } }],
    },
    c,
  );
  assert.equal(dup.ok, true, JSON.stringify(dup));
  if (dup.ok) assert.equal((dup.payload.slots!.plan[0].data as any).steps[0].args[0], 'echo 192.0.2.90');

  // Truly undeclared ${addr:missing} still reports at the step pointer.
  const undeclared = lowerPlanIr(
    {
      schema: 'plan-ir@1',
      item: 'b-undecl',
      handling: 'handled',
      text: 'undeclared',
      address_bindings: { target: { role: 'backend_server', family: 'ipv4', service: { proto: 'tcp', port: 8080 } } },
      steps: [{ object: 'host0', method: 'shell', args: ['echo ${addr:missing}'], keywords: {} }],
      expects: [{ after: 1, locator: { atom_id: 'a4' } }],
    },
    c,
  );
  assert.equal(undeclared.ok, false);
  if (!undeclared.ok) {
    assert.equal(undeclared.problems.length, 1);
    assert.equal(undeclared.problems[0]?.code, 'address_binding_unresolved');
    assert.equal(undeclared.problems[0]?.pointer, '/steps/0/args/0');
  }

  // service on non-backend_server role is rejected at /address_bindings/<key>/service without duplicate placeholder error.
  for (const role of ['dut_interface', 'client_host', 'leased_ip', 'custom'] as const) {
    const badRole = lowerPlanIr(
      {
        schema: 'plan-ir@1',
        item: `b-role-${role}`,
        handling: 'handled',
        text: 'bad role',
        address_bindings: { target: { role, family: 'ipv4', ...(role === 'custom' ? { literal: '203.0.113.5' } : {}), service: { proto: 'tcp', port: 80 } } },
        steps: [{ object: 'host0', method: 'shell', args: ['echo ${addr:target}'], keywords: {} }],
        expects: [{ after: 1, locator: { atom_id: 'a4' } }],
      },
      c,
    );
    assert.equal(badRole.ok, false);
    if (!badRole.ok) {
      assert.equal(badRole.problems.length, 1, JSON.stringify(badRole.problems));
      assert.equal(badRole.problems[0]?.code, 'address_binding_unresolved');
      assert.equal(badRole.problems[0]?.pointer, '/address_bindings/target/service');
      // The model that wrote the plan reads it: English, with the role it gave and the one that takes a service.
      const said = badRole.problems[0]!.message;
      assert.doesNotMatch(said, /[\u3000-\u9fff\uff00-\uffef]/, said);
      for (const value of [role, 'backend_server']) assert.ok(said.includes(value), said);
    }
  }
});

test('shared author_case_literal accepts an identical target IP, and two distinct target IPs become positional rebindings under either naming order', () => {
  const twoServers = {
    name: 'bed-map',
    devices: [
      { name: 'x', type: 'server', ipv4: [{ family: 'ipv4' as const, address: '192.0.2.31', value: 0xc000021fn, prefix: 24, subnet: '192.0.2.0/24' }], ipv6: [] },
      { name: 'y', type: 'server', ipv4: [{ family: 'ipv4' as const, address: '192.0.2.32', value: 0xc0000220n, prefix: 24, subnet: '192.0.2.0/24' }], ipv6: [] },
    ],
    services: [
      { host: 'x', ip: '192.0.2.31', proto: 'tcp', port: 80 },
      { host: 'y', ip: '192.0.2.32', proto: 'tcp', port: 80 },
    ],
  };
  const c = ctx({ profileBed: 'bed-map', bed: twoServers });

  // Same author_case_literal mapped to the same target IP succeeds with a single replacement entry.
  const same = lowerPlanIr(
    {
      schema: 'plan-ir@1',
      item: 'same-target',
      handling: 'handled',
      text: 'same target',
      address_bindings: {
        early: { role: 'backend_server', family: 'ipv4', device: 'x', author_case_literal: '198.51.100.9' },
        late: { role: 'backend_server', family: 'ipv4', device: 'x', author_case_literal: '198.51.100.9' },
      },
      steps: [{ object: 'host0', method: 'shell', args: ['echo ${addr:early} ${addr:late}'], keywords: {} }],
      expects: [{ after: 1, locator: { atom_id: 'a4' } }],
    },
    c,
  );
  assert.equal(same.ok, true, JSON.stringify(same));
  if (same.ok) {
    assert.deepEqual((same.payload.slots!.plan[0].data as any).replacements, [{ case: '198.51.100.9', bed: '192.0.2.31' }]);
  }

  // The same author_case_literal bound to two distinct target IPs lowers under both naming orders. Each use is a positional rebinding
  // and, with two destinations, the address is no one-to-one replacement.
  for (const [left, right] of [['early', 'late'], ['late', 'early']] as const) {
    const split = lowerPlanIr(
      {
        schema: 'plan-ir@1',
        item: 'conflict-target',
        handling: 'handled',
        text: 'two roles',
        address_bindings: {
          [left]: { role: 'backend_server', family: 'ipv4', device: 'x', author_case_literal: '198.51.100.9' },
          [right]: { role: 'backend_server', family: 'ipv4', device: 'y', author_case_literal: '198.51.100.9' },
        },
        steps: [left, right].map((name) => ({ object: 'host0', method: 'shell', args: [`echo \${addr:${name}}`], keywords: {} })),
        expects: [{ after: 1, locator: { atom_id: 'a4' } }],
      },
      c,
    );
    assert.equal(split.ok, true, JSON.stringify(split));
    if (split.ok) {
      const data = split.payload.slots!.plan[0].data as { replacements: unknown; recomposition: { rebindings: unknown } };
      assert.deepEqual(data.replacements, []);
      assert.deepEqual(data.recomposition.rebindings, ['192.0.2.31', '192.0.2.32'].map((to, i) => ({ slot: `/steps/${i}/args/0#0`, from: '198.51.100.9', to, source_of_value: 'backend_server' })));
    }
  }
});

test('expects[].op supports equals and preserves it through lowerPlanIr and BASE_IR_SCHEMA', () => {
  const schema = BASE_IR_SCHEMA as any;
  assert.deepEqual(schema.properties.expects.items.properties.op.enum, ['not_found', 'equals', 'found_times', 'number_before', 'number_after']);
  assert.deepEqual(schema.properties.address_bindings.additionalProperties.properties.service.properties.proto.enum, ['tcp', 'udp']);
  const out = lowerPlanIr(
    {
      schema: 'plan-ir@1',
      item: 'eq-item',
      handling: 'handled',
      text: 'exact expect',
      steps: [{ object: 'host0', method: 'shell', args: ['echo 健康检查设置成功'], keywords: {} }],
      expects: [{ after: 1, op: 'equals', locator: { atom_id: 'a4' } }],
    },
    ctx(),
  );
  assert.equal(out.ok, true, JSON.stringify(out));
  if (!out.ok) return;
  const expects = (out.payload.slots!.plan[0].data as any).expects;
  assert.equal(expects.length, 1);
  assert.equal(expects[0].op, 'equals');
  assert.equal(expects[0].text, '健康检查设置成功');
  assert.equal(expects[0].after, 1);
});

test('the count of an expect stays with it, and a count without an op is one of how often the text occurs', () => {
  const sent = (expect: Record<string, unknown>) => {
    const lowered = lowerPlanIr(readPlan({ steps: [{ object: 'host0', method: 'shell', args: ['ss -tln'], keywords: {} }], expects: [{ after: 1, locator: { atom_id: 'a4' }, ...expect }] }), ctx());
    assert.ok(lowered.ok, JSON.stringify(lowered));
    const [{ op, count, min, max }] = (lowered.payload.slots!.plan[0]!.data as { expects: Array<{ op?: string; count?: number; min?: number; max?: number }> }).expects;
    return [op, count, ...(min === undefined ? [] : [min, max])];
  };
  assert.deepEqual([{}, { count: 3 }, { op: 'found_times', count: 3 }, { op: 'not_found', count: 3 }].map(sent), [[undefined, undefined], ['found_times', 3], ['found_times', 3], ['not_found', 3]], 'an op beside which a count means nothing is left for the check to refuse');
  assert.deepEqual(sent({ op: 'number_before', min: 45, max: 60, text: '(s)' }), ['number_before', undefined, 45, 60]);
});

test('cleanup_mode manual prefixes cleanup_ without double prefixing and avoids block ID collisions', () => {
  const ir = {
    schema: 'plan-ir@1',
    item: 'manual-id-prefix',
    handling: 'handled',
    text: 'manual cleanup id prefixing',
    cleanup_mode: 'manual',
    blocks: [
      { id: 'b_custom_a', kind: 'CONFIG', call: { object: 'seat0', method: 'command', args: ['widget custom-a'], keywords: {} } },
      { id: 'b_custom_b', kind: 'CONFIG', call: { object: 'seat0', method: 'command', args: ['widget custom-b'], keywords: {} } },
    ],
    manual_cleanup_blocks: [
      { step_or_block_id: 'b_custom_a', call: { object: 'seat0', method: 'command', args: ['clear custom-a'], keywords: {} }, reason: '无规则覆盖A', rationale: '手工清理A' },
      { step_or_block_id: 'cleanup_b_custom_b', call: { object: 'seat0', method: 'command', args: ['clear custom-b'], keywords: {} }, reason: '无规则覆盖B', rationale: '手工清理B' },
    ],
  };
  const out = lowerPlanIr(ir, ctx());
  assert.equal(out.ok, true, JSON.stringify(out));
  if (!out.ok) return;
  const blocks = (out.payload.slots!.plan[0].data as any).blocks as Array<{ id: string; cleanup?: boolean; call: { args: string[] } }>;
  const ids = blocks.map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length, `expected unique block IDs, got ${JSON.stringify(ids)}`);
  // What was set up last is undone first, in whatever order the writer listed the undos.
  assert.deepEqual(ids, ['b_custom_a', 'b_custom_b', 'cleanup_b_custom_b', 'cleanup_b_custom_a']);
  assert.deepEqual(
    blocks.filter((b) => b.cleanup).map((b) => [b.id, b.call.args[0]]),
    [['cleanup_b_custom_b', 'clear custom-b'], ['cleanup_b_custom_a', 'clear custom-a']],
  );
});

test('cleanup_mode manual preserves auto-derived inverse cleanups for uncovered mutating blocks without duplicating covered ones', () => {
  const ir = {
    schema: 'plan-ir@1',
    item: 'manual-mixed-cleanup',
    handling: 'handled',
    text: 'manual plus auto inverse cleanup',
    address_bindings: {
      client: { role: 'client_host', family: 'ipv4' },
      vip: { role: 'dut_interface', family: 'ipv4', same_subnet_as: 'client' },
    },
    cleanup_mode: 'manual',
    blocks: [
      { id: 'b_pool', kind: 'CONFIG', call: { object: 'seat0', method: 'command', args: ['widget pool add p1'], keywords: {} } },
      { id: 'b_health', kind: 'CONFIG', call: { object: 'seat0', method: 'command', args: ['widget health p1 5'], keywords: {} } },
      { id: 'b_custom', kind: 'CONFIG', call: { object: 'seat0', method: 'command', args: ['widget custom-thing'], keywords: {} } },
      { id: 'b_toggle', kind: 'CONFIG', call: { object: 'seat0', method: 'command', args: ['widget feature on ${addr:vip}'], keywords: {} } },
      { id: 'b_show', kind: 'CONFIG', call: { object: 'seat0', method: 'command', args: ['show widget health'], keywords: {} } },
    ],
    manual_cleanup_blocks: [
      { step_or_block_id: 'b_custom', call: { object: 'seat0', method: 'command', args: ['clear custom-thing'], keywords: {} }, reason: '无规则覆盖', rationale: '手工清理' },
    ],
  };
  const out = lowerPlanIr(ir, ctx());
  assert.equal(out.ok, true, JSON.stringify(out));
  if (!out.ok) return;
  const blocks = (out.payload.slots!.plan[0].data as any).blocks as Array<{ id: string; cleanup?: boolean; call: { args: string[] } }>;
  const ids = blocks.map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length, `expected unique block IDs, got ${JSON.stringify(ids)}`);
  // The undo of b_custom by hand and those of b_toggle and b_health by rule, in the reverse of the order they were set up in (b_pool is runner-covered, b_show is read-only).
  assert.deepEqual(
    blocks.filter((b) => b.cleanup).map((b) => [b.id, b.call.args[0]]),
    [
      ['cleanup_b_toggle', 'widget feature off 192.0.2.74'],
      ['cleanup_b_custom', 'clear custom-thing'],
      ['cleanup_b_health', 'no widget health p1'],
    ],
  );
});

function managedContext() {
  const c = ctx();
  c.profile!.allowed.push(...['managed', 'remove'].map(method => ({
    method, object: 'seat0', parameters: { line: 'device_cli', context: 'execution_context', option: 'runner_option' },
  })));
  c.profile!.execution_contexts = [
    { object: 'seat0', method: 'managed', id: 'seat-a', segment: 'segment-a', identity: 'member' },
    { object: 'seat0', method: 'remove', id: 'cleanup-a', segment: 'segment-a', identity: 'member' },
    { object: 'seat0', method: 'remove', id: 'seat-a', segment: 'segment-a', identity: 'admin' },
  ];
  return c;
}

const managed = (line: string) => ({ object: 'seat0', method: 'managed', args: [line], keywords: { context: 'seat-a', option: 'not-inherited' } });
const base = { schema: 'plan-ir@1', item: 'synthetic', handling: 'handled' };

test('automatic inverses keep only the registered context of each operation and any required input register', () => {
  for (const blocks of [false, true]) {
    const call = managed(blocks ? 'widget health {} 5' : 'widget health example 5');
    const lowered = lowerPlanIr({ ...base, ...(blocks ? { blocks: [{ kind: 'CONFIG', id: 'change', call, input_register: 'selected' }] } : { steps: [call] }) }, managedContext());
    assert.ok(lowered.ok);
    const data = lowered.payload.slots!.plan[0].data;
    const cleanup = (data[blocks ? 'blocks' : 'steps'] as Record<string, any>[])[1];
    assert.deepEqual((cleanup.call ?? cleanup).keywords, { context: 'seat-a' });
    assert.equal(cleanup.input_register, blocks ? 'selected' : undefined);
  }
  const normal = lowerPlanIr({ ...base, steps: [{ ...managed('widget health example 5'), method: 'command', keywords: { other: 'unused' } }] }, managedContext());
  assert.ok(normal.ok);
  assert.deepEqual((normal.payload.slots!.plan[0].data.steps as Record<string, unknown>[])[1].keywords, {});
  const noRegistration = managedContext();
  noRegistration.profile!.execution_contexts = [];
  for (const c of [ctx(), noRegistration]) assert.equal(lowerPlanIr({ ...base, steps: [managed('widget health p 5')] }, c).ok, false);
});

test('manual inverses use the destination method’s unique registration for the original device, segment and identity, and keep what their writer gave beside the line', () => {
  const call = managed('widget custom example');
  const lower = (blocks: boolean, method: string, context?: string, env = managedContext()) => lowerPlanIr({
    ...base, cleanup_mode: 'manual',
    ...(blocks ? { blocks: [{ kind: 'CONFIG', id: 'change', call }] } : { steps: [{ id: 'change', ...call }] }),
    manual_cleanup_blocks: [{ step_or_block_id: 'change', reason: 'synthetic', rationale: 'synthetic',
      call: { object: 'seat0', method, args: ['clear example'], keywords: { option: 'given', ...(context ? { context } : {}) } } }],
  }, env);
  for (const blocks of [false, true]) {
    for (const [method, expected] of [['managed', 'seat-a'], ['remove', 'cleanup-a']]) {
      for (const value of [expected, undefined]) {
        const result = lower(blocks, method, value);
        assert.ok(result.ok);
        const cleanup = (result.payload.slots!.plan[0].data[blocks ? 'blocks' : 'steps'] as Record<string, any>[])[1];
        assert.deepEqual((cleanup.call ?? cleanup).keywords, { option: 'given', context: expected });
        if (blocks) assert.notEqual(cleanup.id, 'change');
      }
    }
    assert.equal(lower(blocks, 'remove', 'seat-a').ok, false);
    assert.equal(lower(blocks, 'command').ok, false);
    const ambiguous = managedContext();
    ambiguous.profile!.execution_contexts = [...ambiguous.profile!.execution_contexts!, { object: 'seat0', method: 'remove', id: 'another', segment: 'segment-a', identity: 'member' }];
    assert.equal(lower(blocks, 'remove', undefined, ambiguous).ok, false);
  }
});

test('a unique declared route is filled once without losing timeout or turning an ambiguous route into a default', () => {
  const c = managedContext();
  const [firstRoute,...others] = c.profile!.execution_contexts!;
  c.profile!.execution_contexts = [{ ...firstRoute, segment: null },...others];
  const call = { ...managed('widget health example 5'), keywords:{timeout:120} };
  const ir = { ...base, steps:[call] };
  const first = lowerPlanIr(ir,c);
  assert.ok(first.ok,JSON.stringify(first));
  const steps = first.payload.slots!.plan[0].data.steps as Record<string,unknown>[];
  assert.deepEqual(steps[0].keywords,{context:'seat-a',timeout:120});
  assert.deepEqual(call.keywords,{timeout:120});
  c.profile!.execution_contexts = [...c.profile!.execution_contexts, {...firstRoute, segment:null, id:'test',identity:'other'}];
  assert.equal(lowerPlanIr(ir,c).ok,false);
});

test('service-qualified lowering supports console and load-balancer hosts, CIDR subnet fallback, and name/application disambiguation', () => {
  const mkIface = (address: string, value: bigint, subnet = '192.0.2.64/26', prefix = 26) => ({
    family: 'ipv4' as const,
    address,
    value,
    prefix,
    subnet,
  });
  const bed = {
    name: 'bed-multi',
    devices: [
      { name: 'dut0', type: 'load-balancer', ipv4: [mkIface('192.0.2.10', 0xc000020an, '192.0.2.0/26'), mkIface('192.0.2.74', 0xc000024an, '192.0.2.64/26')], ipv6: [] },
      { name: 'dut1', type: 'load-balancer', ipv4: [mkIface('192.0.2.75', 0xc000024bn, '192.0.2.64/26')], ipv6: [] },
      { name: 'console0', type: 'console', ipv4: [mkIface('192.0.2.20', 0xc0000214n, '192.0.2.0/26')], ipv6: [] },
      { name: 'console1', type: 'console', ipv4: [], ipv6: [] },
      { name: 'server0', type: 'server', ipv4: [mkIface('192.0.2.90', 0xc000025an, '192.0.2.64/26')], ipv6: [] },
      { name: 'server1', type: 'server', ipv4: [mkIface('192.0.2.91', 0xc000025bn, '192.0.2.64/26')], ipv6: [] },
    ],
    services: [
      { host: 'console0', ip: '192.0.2.20', proto: 'tcp', port: 8080, name: 'ctrl-http', application: 'web' },
      { host: 'console1', ip: '192.0.2.30', proto: 'tcp', port: 9001, name: 'cidr-fallback', application: 'web' },
      { host: 'console1', ip: '203.0.113.50', proto: 'tcp', port: 9002, name: 'off-cidr', application: 'web' },
      { host: 'dut1', ip: '192.0.2.75', proto: 'tcp', port: 8443, name: 'tls-peer', application: 'tls' },
      { host: 'server0', ip: '192.0.2.90', proto: 'tcp', port: 80, name: 'web-a', application: 'http' },
      { host: 'server1', ip: '192.0.2.91', proto: 'tcp', port: 80, name: 'web-b', application: 'metrics' },
      { host: 'server0', ip: '192.0.2.90', proto: 'udp', port: 5353, name: 'dns-a', application: 'dns' },
    ],
  };
  const c = ctx({ profileBed: 'bed-multi', bed });
  const runBinding = (bindings: Record<string, unknown>, step = 'probe ${addr:target}', env = c) =>
    lowerPlanIr(
      {
        schema: 'plan-ir@1',
        item: 'svc-item',
        handling: 'handled',
        text: 'service lowering',
        address_bindings: bindings as any,
        steps: [{ object: 'host0', method: 'shell', args: [step], keywords: {} }],
        expects: [{ after: 1, locator: { atom_id: 'a4' } }],
      },
      env,
    );

  // Console-hosted service matches and propagates its subnet to same_subnet_as.
  const consoleOut = runBinding(
    {
      target: { role: 'backend_server', family: 'ipv4', service: { proto: 'tcp', port: 8080 } },
      vip: { role: 'dut_interface', family: 'ipv4', same_subnet_as: 'target' },
    },
    'probe ${addr:target} via ${addr:vip}',
  );
  assert.equal(consoleOut.ok, true, JSON.stringify(consoleOut));
  if (consoleOut.ok) assert.equal((consoleOut.payload.slots!.plan[0].data as any).steps[0].args[0], 'probe 192.0.2.20 via 192.0.2.10');

  // Console with no matching interface resolves subnet via containing bed CIDR (192.0.2.0/26).
  const cidrOut = runBinding(
    {
      target: { role: 'backend_server', family: 'ipv4', service: { proto: 'tcp', port: 9001 } },
      vip: { role: 'dut_interface', family: 'ipv4', same_subnet_as: 'target' },
    },
    'probe ${addr:target} via ${addr:vip}',
  );
  assert.equal(cidrOut.ok, true, JSON.stringify(cidrOut));
  if (cidrOut.ok) assert.equal((cidrOut.payload.slots!.plan[0].data as any).steps[0].args[0], 'probe 192.0.2.30 via 192.0.2.10');

  // Service IP outside every bed CIDR resolves with subnet=null when reqSubnet=null, and fails when same_subnet_as demands a subnet.
  const offCidrOk = runBinding({ target: { role: 'backend_server', family: 'ipv4', service: { proto: 'tcp', port: 9002 } } });
  assert.equal(offCidrOk.ok, true, JSON.stringify(offCidrOk));
  if (offCidrOk.ok) assert.equal((offCidrOk.payload.slots!.plan[0].data as any).steps[0].args[0], 'probe 203.0.113.50');
  const offCidrMismatch = runBinding({
    vip: { role: 'dut_interface', family: 'ipv4', device: 'dut0' },
    target: { role: 'backend_server', family: 'ipv4', same_subnet_as: 'vip', service: { proto: 'tcp', port: 9002 } },
  });
  assert.equal(offCidrMismatch.ok, false);
  if (!offCidrMismatch.ok) {
    assert.equal(offCidrMismatch.problems.length, 1);
    assert.equal(offCidrMismatch.problems[0]?.pointer, '/address_bindings/target/service');
  }

  // Load-balancer-hosted service resolves and inherits dut1's subnet; excluding dut1 fails cleanly without duplicate placeholder error.
  const lbOut = runBinding(
    {
      target: { role: 'backend_server', family: 'ipv4', service: { proto: 'tcp', port: 8443 } },
      vip: { role: 'dut_interface', family: 'ipv4', device: 'dut0', same_subnet_as: 'target' },
    },
    'probe ${addr:target} via ${addr:vip}',
  );
  assert.equal(lbOut.ok, true, JSON.stringify(lbOut));
  if (lbOut.ok) assert.equal((lbOut.payload.slots!.plan[0].data as any).steps[0].args[0], 'probe 192.0.2.75 via 192.0.2.74');
  const lbExcluded = runBinding({ target: { role: 'backend_server', family: 'ipv4', exclude_seats: ['dut1'], service: { proto: 'tcp', port: 8443 } } });
  assert.equal(lbExcluded.ok, false);
  if (!lbExcluded.ok) {
    assert.equal(lbExcluded.problems.length, 1);
    assert.equal(lbExcluded.problems[0]?.pointer, '/address_bindings/target/service');
  }

  // Multi-host same proto/port is ambiguous without qualifier, and disambiguated by name, application, device, or exclude_seats.
  const ambig = runBinding({ target: { role: 'backend_server', family: 'ipv4', service: { proto: 'tcp', port: 80 } } });
  assert.equal(ambig.ok, false);
  if (!ambig.ok) {
    assert.equal(ambig.problems.length, 1);
    assert.equal(ambig.problems[0]?.pointer, '/address_bindings/target/service');
    assert.ok(ambig.problems[0]?.message.includes('192.0.2.90') && ambig.problems[0]?.message.includes('192.0.2.91'));
  }
  const byName = runBinding({ target: { role: 'backend_server', family: 'ipv4', service: { proto: 'tcp', port: 80, name: 'web-b' } } });
  assert.equal(byName.ok && (byName.payload.slots!.plan[0].data as any).steps[0].args[0], 'probe 192.0.2.91');
  const byApp = runBinding({ target: { role: 'backend_server', family: 'ipv4', service: { proto: 'tcp', port: 80, application: 'http' } } });
  assert.equal(byApp.ok && (byApp.payload.slots!.plan[0].data as any).steps[0].args[0], 'probe 192.0.2.90');
  const byExclude = runBinding({ target: { role: 'backend_server', family: 'ipv4', exclude_seats: ['server0'], service: { proto: 'tcp', port: 80 } } });
  assert.equal(byExclude.ok && (byExclude.payload.slots!.plan[0].data as any).steps[0].args[0], 'probe 192.0.2.91');

  // Reversing bed arrays produces identical results (order invariance).
  const reversedEnv = ctx({
    profileBed: 'bed-multi',
    bed: { ...bed, devices: [...bed.devices].reverse(), services: [...bed.services].reverse() },
  });
  const byAppRev = runBinding({ target: { role: 'backend_server', family: 'ipv4', service: { proto: 'tcp', port: 80, application: 'metrics' } } }, 'probe ${addr:target}', reversedEnv);
  assert.equal(byAppRev.ok && (byAppRev.payload.slots!.plan[0].data as any).steps[0].args[0], 'probe 192.0.2.91');

  // backend_server without spec.service: allows non-server service host when spec.device names it or when no server-type device exists.
  const namedConsole = runBinding({ target: { role: 'backend_server', family: 'ipv4', device: 'console0' } });
  assert.equal(namedConsole.ok && (namedConsole.payload.slots!.plan[0].data as any).steps[0].args[0], 'probe 192.0.2.20');
  const noServerBed = {
    name: 'bed-nosrv',
    devices: [
      { name: 'dut0', type: 'load-balancer', ipv4: [mkIface('192.0.2.10', 0xc000020an, '192.0.2.0/26')], ipv6: [] },
      { name: 'console0', type: 'console', ipv4: [mkIface('192.0.2.20', 0xc0000214n, '192.0.2.0/26')], ipv6: [] },
    ],
    services: [{ host: 'console0', ip: '192.0.2.20', proto: 'tcp', port: 8080, name: 'ctrl' }],
  };
  const fallbackNoServer = runBinding({ target: { role: 'backend_server', family: 'ipv4' } }, 'probe ${addr:target}', ctx({ profileBed: 'bed-nosrv', bed: noServerBed }));
  assert.equal(fallbackNoServer.ok && (fallbackNoServer.payload.slots!.plan[0].data as any).steps[0].args[0], 'probe 192.0.2.20');

  // Non-backend_server role rejects service selector cleanly; BASE_IR_SCHEMA declares proto, port, name, application.
  const badRole = runBinding({ target: { role: 'dut_interface', family: 'ipv4', service: { proto: 'tcp', port: 80 } } });
  assert.equal(badRole.ok, false);
  if (!badRole.ok) {
    assert.equal(badRole.problems.length, 1);
    assert.equal(badRole.problems[0]?.pointer, '/address_bindings/target/service');
  }
  const svcProps = (BASE_IR_SCHEMA as any).properties.address_bindings.additionalProperties.properties.service.properties;
  assert.deepEqual(Object.keys(svcProps).sort(), ['application', 'name', 'port', 'proto']);
});

test('service-qualified IPv6 deduplicates alternate spellings and shared author_case_literal accepts an identical target IP', () => {
  const v6Bed = {
    name: 'bed-v6',
    devices: [{
      name: 'console0',
      type: 'console',
      ipv4: [],
      ipv6: [{ family: 'ipv6' as const, address: '2001:db8::7', value: 0x20010db8000000000000000000000007n, prefix: 64, subnet: '2001:db8::/64' }],
    }],
    services: [
      { host: 'console0', ip: '2001:0db8::7', proto: 'tcp', port: 443, name: 'v6-a' },
      { host: 'console0', ip: '2001:db8:0:0::7', proto: 'tcp', port: 443, name: 'v6-b' },
    ],
  };
  const v6Out = lowerPlanIr(
    {
      schema: 'plan-ir@1',
      item: 'v6',
      handling: 'handled',
      text: 'v6 service',
      address_bindings: { target: { role: 'backend_server', family: 'ipv6', service: { proto: 'tcp', port: 443 } } },
      steps: [{ object: 'host0', method: 'shell', args: ['probe https://[${addr:target}]:443'], keywords: {} }],
      expects: [{ after: 1, locator: { atom_id: 'a4' } }],
    },
    ctx({ profileBed: 'bed-v6', bed: v6Bed }),
  );
  assert.equal(v6Out.ok, true, JSON.stringify(v6Out));
  if (v6Out.ok) assert.equal((v6Out.payload.slots!.plan[0].data as any).steps[0].args[0], 'probe https://[2001:db8::7]:443');

  const twoHosts = {
    name: 'bed-map',
    devices: [
      { name: 'x', type: 'server', ipv4: [{ family: 'ipv4' as const, address: '192.0.2.31', value: 0xc000021fn, prefix: 24, subnet: '192.0.2.0/24' }], ipv6: [] },
      { name: 'y', type: 'server', ipv4: [{ family: 'ipv4' as const, address: '192.0.2.32', value: 0xc0000220n, prefix: 24, subnet: '192.0.2.0/24' }], ipv6: [] },
    ],
    services: [
      { host: 'x', ip: '192.0.2.31', proto: 'tcp', port: 80 },
      { host: 'y', ip: '192.0.2.32', proto: 'tcp', port: 80 },
    ],
  };
  const mapCtx = ctx({ profileBed: 'bed-map', bed: twoHosts });

  // Same author_case_literal mapped to identical target IP succeeds with one replacement.
  const sameTarget = lowerPlanIr(
    {
      schema: 'plan-ir@1',
      item: 'same-target',
      handling: 'handled',
      text: 'same target',
      address_bindings: {
        early: { role: 'backend_server', family: 'ipv4', device: 'x', author_case_literal: '198.51.100.9' },
        late: { role: 'backend_server', family: 'ipv4', device: 'x', author_case_literal: '198.51.100.9' },
      },
      steps: [{ object: 'host0', method: 'shell', args: ['echo ${addr:early} ${addr:late}'], keywords: {} }],
      expects: [{ after: 1, locator: { atom_id: 'a4' } }],
    },
    mapCtx,
  );
  assert.equal(sameTarget.ok, true, JSON.stringify(sameTarget));
  if (sameTarget.ok) assert.deepEqual((sameTarget.payload.slots!.plan[0].data as any).replacements, [{ case: '198.51.100.9', bed: '192.0.2.31' }]);
});

function loweredLine(bindings: Record<string, unknown>, context: PlanLoweringContext, line = 'echo ${addr:anchor} ${addr:server}') {
  return lowerPlanIr({
    schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't', address_bindings: bindings,
    steps: [{ object: 'host0', method: 'shell', args: [line], keywords: {} }], expects: [],
  }, context);
}

function lineOf(out: ReturnType<typeof loweredLine>): string {
  assert.equal(out.ok, true, JSON.stringify(out));
  if (!out.ok) return '';
  return (out.payload.slots!.plan[0].data as { steps: Array<{ args: string[] }> }).steps[0]!.args[0]!;
}

function refused(out: ReturnType<typeof loweredLine>): void {
  assert.equal(out.ok, false);
  if (out.ok) return;
  assert.ok(out.problems.some((problem) => problem.code === 'address_binding_unresolved'));
}

function withRouter(services?: readonly { host: string; ip: string; proto: string; port: number }[]): PlanLoweringContext {
  const context = ctx();
  context.bed!.devices.push({ name: 'router0', type: 'router', ipv4: [{ family: 'ipv4', address: '192.0.2.1', value: 0xc0000201n, prefix: 26, subnet: '192.0.2.0/26' }], ipv6: [] });
  if (services) context.bed!.services = services.map((row) => ({ ...row }));
  return context;
}

test('same_subnet_as chooses a verified subnet and stays feasible when the relationship is reversed', () => {
  const dut = { role: 'dut_interface', family: 'ipv4', device: 'dut0' };
  const server = { role: 'backend_server', family: 'ipv4', author_case_literal: '192.0.2.200' };
  const client = { role: 'client_host', family: 'ipv4', device: 'client0' };
  const router = { role: 'client_host', family: 'ipv4', device: 'router0' };
  const relate = (anchor: Record<string, unknown>, other: Record<string, unknown>, reverse: boolean) => reverse
    ? { anchor: { ...anchor, same_subnet_as: 'server' }, server: other }
    : { anchor, server: { ...other, same_subnet_as: 'anchor' } };
  const clientService = [{ host: 'client0', ip: '192.0.2.80', proto: 'tcp', port: 9 }];
  for (const reverse of [false, true]) {
    for (const services of [null, [], clientService] as const) {
      const context = services === null ? ctx() : withRouter(services);
      const out = loweredLine(relate(dut, server, reverse), context);
      assert.equal(lineOf(out), 'echo 192.0.2.74 192.0.2.90');
      if (out.ok) assert.deepEqual((out.payload.slots!.plan[0].data as { replacements: unknown }).replacements, [{ case: '192.0.2.200', bed: '192.0.2.90' }]);
    }
    const onClient = loweredLine(relate(client, server, reverse), ctx());
    assert.equal(lineOf(onClient), 'echo 192.0.2.80 192.0.2.90');
    for (const services of [null, []] as const) refused(loweredLine(relate(router, server, reverse), services === null ? withRouter() : withRouter([])));
  }
  assert.equal(lineOf(loweredLine({ anchor: dut }, ctx(), 'echo ${addr:anchor}')), 'echo 192.0.2.10');
  assert.equal(lineOf(loweredLine({ server }, ctx(), 'echo ${addr:server}')), 'echo 192.0.2.90');

  const leased = withRouter([]);
  leased.now = '2026-01-01T00:00:00.000Z';
  leased.leases = [
    { key: 'bed/bed-a/ip/192.0.2.12', until: null, mine: true },
    { key: 'bed/bed-a/ip/192.0.2.73', until: null, mine: true },
  ];
  const lease = { role: 'leased_ip', family: 'ipv4', author_case_literal: '192.0.2.200' };
  for (const reverse of [false, true]) {
    const onClient = loweredLine(relate(client, lease, reverse), leased);
    assert.equal(lineOf(onClient), 'echo 192.0.2.80 192.0.2.73');
    if (onClient.ok) assert.deepEqual((onClient.payload.slots!.plan[0].data as { replacements: unknown }).replacements, [{ case: '192.0.2.200', bed: '192.0.2.73' }]);
    assert.equal(lineOf(loweredLine(relate(router, lease, reverse), leased)), 'echo 192.0.2.1 192.0.2.12');
  }
  const missingLease = withRouter([]);
  missingLease.now = leased.now;
  missingLease.leases = [{ key: 'bed/bed-a/ip/192.0.2.250', until: null, mine: true }];
  for (const reverse of [false, true]) refused(loweredLine(relate(client, lease, reverse), missingLease));

  const customOn = { role: 'custom', family: 'ipv4', literal: '192.0.2.74' };
  const customOff = { role: 'custom', family: 'ipv4', literal: '192.0.2.10' };
  for (const reverse of [false, true]) {
    assert.equal(lineOf(loweredLine(relate(client, customOn, reverse), ctx())), 'echo 192.0.2.80 192.0.2.74');
    refused(loweredLine(relate(client, customOff, reverse), ctx()));
  }
  assert.equal(lineOf(loweredLine({ server: customOff }, ctx(), 'echo ${addr:server}')), 'echo 192.0.2.10');
  assert.equal(lineOf(loweredLine({ server: { role: 'custom', family: 'ipv4', literal: '203.0.113.9' } }, ctx(), 'echo ${addr:server}')), 'echo 203.0.113.9');
});

test('subnet takes the address of the device on the named subnet, and one without an address of the binding is refused with those that have one', () => {
  const dut = { role: 'dut_interface', family: 'ipv4', device: 'dut0' }, server = { role: 'backend_server', family: 'ipv4' };
  const alone = (subnet: string) => loweredLine({ anchor: { ...dut, subnet } }, ctx(), 'echo ${addr:anchor}');
  assert.equal(lineOf(alone('192.0.2.0/26')), 'echo 192.0.2.10');
  assert.equal(lineOf(alone('192.0.2.64/26')), 'echo 192.0.2.74');
  assert.equal(lineOf(loweredLine({ anchor: { ...dut, subnet: '192.0.2.64/26' }, server: { ...server, same_subnet_as: 'anchor' } }, ctx())), 'echo 192.0.2.74 192.0.2.90');
  assert.equal(lineOf(loweredLine({ anchor: { ...server, subnet: '192.0.2.64/26', service: { proto: 'tcp', port: 80 } } }, ctx(), 'echo ${addr:anchor}')), 'echo 192.0.2.90');
  const none = alone('198.51.100.0/24');
  assert.deepEqual(none.ok ? [] : none.problems.map(({ pointer, message }) => [pointer, message]), [['/address_bindings/anchor/subnet', 'subnet received "198.51.100.0/24"; this binding has an address on: 192.0.2.0/26, 192.0.2.64/26']]);
  refused(loweredLine({ anchor: { ...dut, subnet: '192.0.2.0/26' }, server: { ...server, same_subnet_as: 'anchor' } }, ctx()));
});

test('a subnet is the one of the inventory however it is written, and another prefix or an address within it is not', () => {
  const at = (address: string, subnet: string) => ({ family: 'ipv6' as const, address, value: 0xfd000db8000000000000000000000007n, prefix: 64, subnet }), bed = { ...ctx().bed!, devices: [{ name: 'dut0', type: 'load-balancer', ipv4: [], ipv6: [at('fd00:db8::7', 'fd00:db8:0:0:0:0:0:0/64')] }] };
  const on = (subnet: string) => loweredLine({ anchor: { role: 'dut_interface', family: 'ipv6', device: 'dut0', subnet } }, { ...ctx(), bed }, 'echo ${addr:anchor}');
  for (const subnet of ['fd00:db8::/64', 'FD00:DB8:0:0::/64', 'fd00:db8:0:0:0:0:0:0/64']) assert.equal(lineOf(on(subnet)), 'echo fd00:db8::7', subnet);
  for (const subnet of ['fd00:db8::/63', 'fd00:db8::8/64', 'fd00:db8:1::/64', 'inside']) { const none = on(subnet); assert.deepEqual(none.ok ? [] : none.problems.map(({ message }) => message), [`subnet received "${subnet}"; this binding has an address on: fd00:db8:0:0:0:0:0:0/64`]); }
});

// Two floating groups of one plan got one address on 2026-12-26, and the check called the plan right.
test('each binding of the role leased_ip has an address of its own, in the order of the keys, and one that a subnet has to serve comes before one that may have any', () => {
  const held = (...addresses: string[]): PlanLoweringContext => ({ ...withRouter([]), now: '2026-01-01T00:00:00.000Z', leases: addresses.map((address) => ({ key: `bed/bed-a/ip/${address}`, until: null, mine: true })) });
  const free = { role: 'leased_ip', family: 'ipv4' }, dut = { role: 'dut_interface', family: 'ipv4', device: 'dut0' }, near = '192.0.2.0/26', two = 'echo ${addr:a} ${addr:b}';
  assert.equal(lineOf(loweredLine({ b: free, a: free }, held('192.0.2.13', '192.0.2.12'), two)), 'echo 192.0.2.12 192.0.2.13');
  assert.equal(lineOf(loweredLine({ a: free, b: { ...free, subnet: near } }, held('192.0.2.12', '192.0.2.73'), two)), 'echo 192.0.2.73 192.0.2.12', 'the one address of a subnet goes to the binding that names it');
  assert.equal(lineOf(loweredLine({ a: free, b: { ...free, same_subnet_as: 'c' }, c: { ...dut, subnet: near } }, held('192.0.2.12', '192.0.2.73'), two)), 'echo 192.0.2.73 192.0.2.12', 'and to the one that shares it with another binding');
  // The first subnet of the device has one address, and the two groups need two.
  for (const [a, b, vip] of [[{ ...free, same_subnet_as: 'vip' }, { ...free, same_subnet_as: 'vip' }, dut], [{ ...free, same_subnet_as: 'b' }, free, { ...dut, same_subnet_as: 'a' }]])
    assert.equal(lineOf(loweredLine({ a, b, vip }, held('192.0.2.12', '192.0.2.73', '192.0.2.75'), `${two} \${addr:vip}`)), 'echo 192.0.2.73 192.0.2.75 192.0.2.74');
  assert.equal(lineOf(loweredLine({ a: free, b: { role: 'custom', family: 'ipv4', literal: '192.0.2.12' } }, held('192.0.2.12', '192.0.2.13'), two)), 'echo 192.0.2.13 192.0.2.12', 'nor one that the plan names itself');
});

test('where there are fewer addresses than bindings of the role leased_ip the refusal says how many there are, and on which subnet', () => {
  const free = { role: 'leased_ip', family: 'ipv4' }, dut = { role: 'dut_interface', family: 'ipv4', device: 'dut0', subnet: '192.0.2.0/26' };
  const told = (bindings: Record<string, unknown>, ...addresses: string[]) => {
    const out = loweredLine(bindings, { ...ctx(), now: '2026-01-01T00:00:00.000Z', leases: addresses.map((address) => ({ key: `bed/bed-a/ip/${address}`, until: null, mine: true })) }, 'echo ${addr:a}');
    return out.ok ? [] : out.problems.map(({ pointer, message }) => [pointer, message]);
  };
  const none = 'SOURCE_ABSENT: no available test-environment address for leased_ip/ipv4', near = { ...free, subnet: '192.0.2.0/26' };
  assert.deepEqual(told({ a: free }), [['/address_bindings/a', `${none}: this run has no ipv4 address for virtual services and floating addresses`]]);
  assert.deepEqual(told({ a: near }), [['/address_bindings/a', `${none} (subnet 192.0.2.0/26): this run has no ipv4 address for virtual services and floating addresses`]]);
  assert.deepEqual(told({ a: { ...free, family: 'ipv6' } }, '192.0.2.12'), [['/address_bindings/a', `${none.replace('ipv4', 'ipv6')}: this run has no ipv6 address for virtual services and floating addresses`]]);
  assert.deepEqual(told({ a: free, b: free, c: free }, '192.0.2.12', '192.0.2.73'), [['/address_bindings/c', `${none}: this run has 2 ipv4 addresses for virtual services and floating addresses (192.0.2.12, 192.0.2.73), and other bindings of this plan take them`]]);
  assert.deepEqual(told({ a: { ...free, same_subnet_as: 'vip' }, b: { ...free, same_subnet_as: 'vip' }, vip: dut }, '192.0.2.12', '192.0.2.73'), [['/address_bindings/b', `${none} (subnet 192.0.2.0/26): this run has 1 ipv4 address there for virtual services and floating addresses (192.0.2.12), and other bindings of this plan take it`]]);
  assert.deepEqual(told({ a: { ...free, same_subnet_as: 'vip' }, vip: dut }, '192.0.2.73'), [['/address_bindings/a', `${none} (subnet 192.0.2.0/26): this run has no ipv4 address there for virtual services and floating addresses`]]);
  assert.deepEqual(told({ a: near, b: near }, '192.0.2.12', '192.0.2.73').map(([pointer]) => pointer), ['/address_bindings/b']);
});

test('a binding whose subnet is not the one of the binding it shares a subnet with is refused with both', () => {
  const dut = { role: 'dut_interface', family: 'ipv4', device: 'dut0', subnet: '192.0.2.0/26' }, two = [['/address_bindings/a/subnet', 'subnet received "192.0.2.64/26", and same_subnet_as names lan, which is on 192.0.2.0/26']];
  const told = (role: string, ...addresses: string[]) => {
    const out = loweredLine({ a: { role, family: 'ipv4', subnet: '192.0.2.64/26', same_subnet_as: 'lan' }, lan: dut }, { ...ctx(), now: '2026-01-01T00:00:00.000Z', leases: addresses.map((address) => ({ key: `bed/bed-a/ip/${address}`, until: null, mine: true })) }, 'echo ${addr:a}');
    return out.ok ? [] : out.problems.map(({ pointer, message }) => [pointer, message]);
  };
  assert.deepEqual([told('leased_ip', '192.0.2.12', '192.0.2.73'), told('client_host')], [two, two]);
  assert.match(told('leased_ip')[0]![1]!, /: this run has no ipv4 address for virtual services and floating addresses$/, 'and where it has no address at all, that');
});

test('same_subnet_as meets a service-qualified backend from either side of the relationship', () => {
  const context = ctx();
  context.bed!.devices.push({ name: 'server1', type: 'server', ipv4: [{ family: 'ipv4', address: '192.0.2.20', value: 0xc0000214n, prefix: 26, subnet: '192.0.2.0/26' }], ipv6: [] });
  context.bed!.services = [{ host: 'server0', ip: '192.0.2.90', proto: 'tcp', port: 80 }, { host: 'server1', ip: '192.0.2.20', proto: 'tcp', port: 81 }];
  const dut = { role: 'dut_interface', family: 'ipv4', device: 'dut0' };
  const backend = (port: number) => ({ role: 'backend_server', family: 'ipv4', service: { proto: 'tcp', port } });
  const line = 'echo ${addr:vip} ${addr:backend}';
  for (const [port, expected] of [[80, 'echo 192.0.2.74 192.0.2.90'], [81, 'echo 192.0.2.10 192.0.2.20']] as const) {
    assert.equal(lineOf(loweredLine({ backend: backend(port), vip: { ...dut, same_subnet_as: 'backend' } }, context, line)), expected);
    assert.equal(lineOf(loweredLine({ vip: dut, backend: { ...backend(port), same_subnet_as: 'vip' } }, context, line)), expected);
  }
  refused(loweredLine({ vip: dut, backend: { ...backend(82), same_subnet_as: 'vip' } }, context, line));
});

test('a service address inside two nested inventory subnets meets a relationship on the wider one, from either side', () => {
  const context = ctx();
  context.bed!.devices.push(
    { name: 'edge0', type: 'load-balancer', ipv4: [{ family: 'ipv4', address: '192.0.2.200', value: 0xc00002c8n, prefix: 24, subnet: '192.0.2.0/24' }], ipv6: [] },
    { name: 'console0', type: 'console', ipv4: [], ipv6: [] },
  );
  context.bed!.services = [{ host: 'console0', ip: '192.0.2.30', proto: 'tcp', port: 9001 }];
  const vip = { role: 'dut_interface', family: 'ipv4', device: 'edge0' };
  const line = 'echo ${addr:vip} ${addr:target}';
  for (const target of [{ role: 'backend_server', family: 'ipv4', service: { proto: 'tcp', port: 9001 } }, { role: 'backend_server', family: 'ipv4', device: 'console0' }]) {
    assert.equal(lineOf(loweredLine({ vip, target: { ...target, same_subnet_as: 'vip' } }, context, line)), 'echo 192.0.2.200 192.0.2.30');
    assert.equal(lineOf(loweredLine({ vip: { ...vip, same_subnet_as: 'target' }, target }, context, line)), 'echo 192.0.2.200 192.0.2.30');
  }
});

function evidenceOf(out: ReturnType<typeof loweredLine>): { steps: string[]; replacements: unknown; rebindings: unknown } {
  assert.equal(out.ok, true, JSON.stringify(out));
  if (!out.ok) return { steps: [], replacements: [], rebindings: [] };
  const data = out.payload.slots!.plan[0].data as { steps: Array<{ args: string[] }>; replacements: unknown; recomposition: { rebindings: unknown } };
  return { steps: data.steps.map((step) => step.args[0]!), replacements: data.replacements, rebindings: data.recomposition.rebindings };
}

test('a network that takes the place of one of the author is recorded as a rebinding, with the mask the author wrote, and is no replacement of a position', () => {
  const net = { role: 'custom', family: 'ipv4', literal: '192.0.2.0', author_case_literal: '198.51.100.0/24' };
  for (const command of ['rule r1 1 ${addr:net}/24', 'echo ${addr:net}']) {
    const out = evidenceOf(loweredLine({ net }, ctx(), command));
    assert.deepEqual([out.steps[0], out.replacements, out.rebindings], [command.replace('${addr:net}', '192.0.2.0'), [], [{ slot: '198.51.100.0/24', from: '198.51.100.0/24', to: '192.0.2.0', source_of_value: 'custom' }]], command);
  }
});

test('a replacement is recorded only for an executable parameter, and a renamed key does not change the uses', () => {
  const author = '192.0.2.200';
  const declared = { role: 'backend_server', family: 'ipv4', author_case_literal: author };
  const declaredRow = { slot: author, from: author, to: '192.0.2.90', source_of_value: 'backend_server' };
  const unused = loweredLine({ server: declared }, ctx(), 'echo 192.0.2.200');
  assert.equal(lineOf(unused), 'echo 192.0.2.200');
  assert.deepEqual(evidenceOf(unused).replacements, []);
  assert.deepEqual(evidenceOf(unused).rebindings, [declaredRow]);
  const described = lowerPlanIr({
    schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't',
    address_bindings: { server: declared },
    steps: [{ object: 'host0', method: 'shell', args: ['echo "http://192.0.2.200/a.txt"'], keywords: {}, description: 'peer ${addr:server}' }],
    expects: [
      { after: 1, text: 'server ready', locator: { atom_id: 'a4' } },
      { after: 1, text: 'saw ${addr:server}', locator: { atom_id: 'a4' } },
    ],
  }, ctx());
  const describedEvidence = evidenceOf(described);
  assert.deepEqual(describedEvidence.steps, ['echo "http://192.0.2.200/a.txt"']);
  const describedData = described.ok ? described.payload.slots!.plan[0].data as { steps: Array<{ description?: string }>; expects: Array<{ text: string }> } : null;
  assert.equal(describedData?.steps[0]!.description, 'peer 192.0.2.90');
  assert.deepEqual(describedData?.expects.map((row) => row.text), ['server ready', 'saw 192.0.2.90']);
  assert.deepEqual(describedEvidence.replacements, []);
  assert.deepEqual(describedEvidence.rebindings, [declaredRow]);
  const keyed = lowerPlanIr({
    schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't',
    address_bindings: { server: declared },
    steps: [{ object: 'host0', method: 'shell', args: ['echo ready'], keywords: { dest: '${addr:server}' }, description: 'peer ${addr:server}' }],
    expects: [{ after: 1, text: 'server ready', locator: { atom_id: 'a4' } }],
  }, ctx());
  const keyedData = keyed.ok ? keyed.payload.slots!.plan[0].data as { steps: Array<{ description?: string; keywords: Record<string, string> }>; replacements: unknown; recomposition: { rebindings: unknown } } : null;
  assert.equal(keyedData?.steps[0]!.description, 'peer 192.0.2.90');
  assert.equal(keyedData?.steps[0]!.keywords.dest, '192.0.2.90');
  assert.deepEqual(keyedData?.replacements, [{ case: author, bed: '192.0.2.90' }]);
  assert.deepEqual(keyedData?.recomposition.rebindings, [
    { slot: '/steps/0/keywords/dest#0', from: author, to: '192.0.2.90', source_of_value: 'backend_server' },
  ]);
  const used = loweredLine({ server: declared }, ctx(), 'echo ${addr:server}');
  assert.equal(lineOf(used), 'echo 192.0.2.90');
  assert.deepEqual(evidenceOf(used).replacements, [{ case: author, bed: '192.0.2.90' }]);
  const repeat = lowerPlanIr({
    schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't',
    address_bindings: { server: declared },
    steps: [
      { object: 'host0', method: 'shell', args: ['echo ${addr:server}'], keywords: {} },
      { object: 'host0', method: 'shell', args: ['echo ${addr:server}'], keywords: {} },
    ],
    expects: [{ after: 1, text: 'server ready', locator: { atom_id: 'a4' } }],
  }, ctx());
  assert.deepEqual(evidenceOf(repeat).steps, ['echo 192.0.2.90', 'echo 192.0.2.90']);
  assert.deepEqual(evidenceOf(repeat).replacements, [{ case: author, bed: '192.0.2.90' }]);
  assert.deepEqual(evidenceOf(repeat).rebindings, [
    { slot: '/steps/0/args/0#0', from: author, to: '192.0.2.90', source_of_value: 'backend_server' },
    { slot: '/steps/1/args/0#0', from: author, to: '192.0.2.90', source_of_value: 'backend_server' },
  ]);
  const mixed = lowerPlanIr({
    schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't',
    address_bindings: { server: declared },
    steps: [
      { object: 'host0', method: 'shell', args: ['echo ${addr:server}'], keywords: {} },
      { object: 'host0', method: 'shell', args: ['echo 192.0.2.200'], keywords: {} },
    ],
    expects: [{ after: 1, text: 'server ready', locator: { atom_id: 'a4' } }],
  }, ctx());
  assert.deepEqual(evidenceOf(mixed).steps, ['echo 192.0.2.90', 'echo 192.0.2.200']);
  assert.deepEqual(evidenceOf(mixed).replacements, [{ case: author, bed: '192.0.2.90' }]);
  assert.deepEqual(evidenceOf(mixed).rebindings, [
    { slot: '/steps/0/args/0#0', from: author, to: '192.0.2.90', source_of_value: 'backend_server' },
  ]);
  const same = loweredLine({ server: { role: 'backend_server', family: 'ipv4', author_case_literal: '192.0.2.90' } }, ctx(), 'echo ${addr:server}');
  assert.equal(lineOf(same), 'echo 192.0.2.90');
  assert.deepEqual(evidenceOf(same).replacements, []);
  assert.deepEqual(evidenceOf(same).rebindings, []);
  const kept = loweredLine({ server: { role: 'backend_server', family: 'ipv4' } }, ctx(), 'echo 192.0.2.200');
  assert.deepEqual(evidenceOf(kept).rebindings, []);
  assert.deepEqual(evidenceOf(kept).replacements, []);
  const pair = (second: string) => ({
    server: { role: 'backend_server', family: 'ipv4', author_case_literal: author },
    [second]: { role: 'dut_interface', family: 'ipv4', device: 'dut0', author_case_literal: author },
  });
  const line = (second: string) => `echo ${'${addr:server}'} ${'${addr:' + second + '}'}`;
  const first = evidenceOf(loweredLine(pair('aa'), ctx(), line('aa')));
  const retry = evidenceOf(loweredLine(pair('aa'), ctx(), line('aa')));
  const renamed = evidenceOf(loweredLine(pair('zz'), ctx(), line('zz')));
  assert.deepEqual(retry, first);
  assert.deepEqual(renamed, first);
  assert.deepEqual(first.steps, ['echo 192.0.2.90 192.0.2.10']);
  assert.deepEqual(first.replacements, []);
  assert.deepEqual(first.rebindings, [
    { slot: '/steps/0/args/0#0', from: author, to: '192.0.2.90', source_of_value: 'backend_server' },
    { slot: '/steps/0/args/0#1', from: author, to: '192.0.2.10', source_of_value: 'dut_interface' },
  ]);
});

test('a quoted CIDR confirms its address, keeps the prefix, and ignores prose, a query and a bad prefix', () => {
  const author = '192.0.2.200';
  const declared = { role: 'backend_server', family: 'ipv4', author_case_literal: author };
  const applied = [{ case: author, bed: '192.0.2.90' }];
  const quoted = loweredLine({ server: declared }, ctx(), 'echo "${addr:server}/32"');
  assert.equal(lineOf(quoted), 'echo "192.0.2.90/32"');
  assert.deepEqual(evidenceOf(quoted).replacements, applied);
  const bare = loweredLine({ server: declared }, ctx(), 'echo ${addr:server}/32');
  assert.equal(lineOf(bare), 'echo 192.0.2.90/32');
  assert.deepEqual(evidenceOf(bare).replacements, applied);
  for (const line of ['echo "${addr:server}/33"', 'echo "${addr:server}/128"', 'echo "sample only ${addr:server}/32"', 'echo "http://192.0.2.1/a.txt?value=${addr:server}/32"']) {
    const out = loweredLine({ server: declared }, ctx(), line);
    assert.equal(lineOf(out).includes('/'), true, line);
    assert.equal(lineOf(out).includes('192.0.2.90'), true, line);
    assert.deepEqual(evidenceOf(out).replacements, [], line);
  }
  const assertion = 'saw 192.0.2.200/32';
  const asserted = lowerPlanIr({
    schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't', address_bindings: { server: declared },
    steps: [{ object: 'host0', method: 'shell', args: ['echo ready'], keywords: {} }],
    expects: [{ after: 1, text: assertion, locator: { atom_id: 'a4' } }],
  }, ctx());
  assert.equal(asserted.ok, true, JSON.stringify(asserted));
  if (asserted.ok) {
    const data = asserted.payload.slots!.plan[0].data as { expects: Array<{ text: string }>; replacements: unknown };
    assert.equal(data.expects[0]!.text, assertion);
    assert.deepEqual(data.replacements, []);
  }
  const v6ctx = ctx();
  const server = v6ctx.bed!.devices.find((device) => device.name === 'server0');
  assert.ok(server);
  server!.ipv6 = [{ family: 'ipv6', address: '2001:db8::90', value: 0x20010db8000000000000000000000090n, prefix: 64, subnet: '2001:db8::/64' }];
  const v6 = { role: 'backend_server', family: 'ipv6', author_case_literal: '2001:db8::1' };
  const wide = loweredLine({ server: v6 }, v6ctx, 'echo "${addr:server}/128"');
  assert.equal(lineOf(wide), 'echo "2001:db8::90/128"');
  assert.deepEqual(evidenceOf(wide).replacements, [{ case: '2001:db8::1', bed: '2001:db8::90' }]);
  const narrow = loweredLine({ server: v6 }, v6ctx, 'echo \'${addr:server}/32\'');
  assert.equal(lineOf(narrow), 'echo \'2001:db8::90/32\'');
  assert.deepEqual(evidenceOf(narrow).replacements, [{ case: '2001:db8::1', bed: '2001:db8::90' }]);
  const broken = loweredLine({ server: v6 }, v6ctx, 'echo "${addr:server}/129"');
  assert.equal(lineOf(broken), 'echo "2001:db8::90/129"');
  assert.deepEqual(evidenceOf(broken).replacements, []);
});

test('an invalid service selector is refused where it is wrong, and nothing else of the binding is echoed', () => {
  const target = { role: 'backend_server', family: 'ipv4', service: { proto: 'tcp', port: 80 } };
  for (const [change, field] of [
    [{ family: 'other' }, 'family'],
    [{ service: null }, 'service'],
    [{ service: { proto: 'tcp', port: 80, other: 'unrelated-value' } }, 'service'],
    [{ service: { proto: 'other', port: 80 } }, 'service/proto'],
    [{ service: { proto: 'tcp', port: 65536 } }, 'service/port'],
  ] as const) {
    const out = loweredLine({ target: { ...target, ...change } }, ctx(), 'echo ${addr:target}');
    assert.equal(out.ok, false, field);
    if (out.ok) continue;
    assert.deepEqual(out.problems.map((problem) => problem.pointer), [`/address_bindings/target/${field}`]);
    assert.ok(!JSON.stringify(out).includes('unrelated-value'));
  }
});

test('a step that puts a file on a host becomes the commands that carry it, and positions still mean the steps as written', () => {
  const content = 'print("${addr:vip}")\n' + '# filler line\n'.repeat(400);
  const file = { path: '/tmp/case_1.py', content };
  const plan = (over: Record<string, unknown> = {}) => lowerPlanIr({
    schema: 'plan-ir@1', item: 'i', handling: 'handled', address_bindings: { vip: { role: 'dut_interface', family: 'ipv4' } },
    steps: [
      { object: 'host0', method: 'shell', args: ['ss -tln'], keywords: {}, description: '看端口' },
      { object: 'host0', method: 'shell', args: [], keywords: {}, description: '写脚本', author_step_refs: ['a1'], file, ...over },
      { object: 'host0', method: 'shell', args: ['python3 /tmp/case_1.py'], keywords: {}, description: '运行' },
    ],
    expects: [{ after: 3, locator: { atom_id: 'a4' } }, { after: 1, locator: { atom_id: 'a4' } }],
  }, ctx());
  const lowered = plan();
  assert.equal(lowered.ok, true, JSON.stringify(lowered));
  if (!lowered.ok) return;
  const data = lowered.payload.slots!.plan[0]!.data as { steps: Array<{ args: string[]; description: string; author_step_refs?: string[]; file?: unknown }>; expects: Array<{ after: number }> };
  assert.ok(data.steps.length > 4 && data.steps.every((step) => step.args.length === 1 && step.file === undefined));
  assert.deepEqual(data.expects.map((e) => data.steps[e.after - 1]!.args[0]), ['python3 /tmp/case_1.py', 'ss -tln']);
  assert.deepEqual(data.steps[1]!.author_step_refs, ['a1']);
  const shown = hostFileTexts(data.steps.map((step) => ({ object: 'host0', line: step.args[0]! })));
  assert.ok(shown.some((text) => text.includes('print("192.0.2.10")')), 'an address binding is resolved inside the file');
  for (const [over, said] of [[{ args: ['x'] }, /args \[\]/], [{ object: 'seat0', method: 'command' }, /no shell of a test host/], [{ file: { path: '/etc/x', content } }, /under \/tmp/], [{ file: { path: '/tmp/x', content: '' } }, /full text/]] as const) {
    const refused = plan(over as Record<string, unknown>);
    assert.ok(!refused.ok && refused.problems.some((p) => p.code === 'host_file_invalid' && p.pointer === '/steps/1/file' && said.test(p.message)), JSON.stringify(refused));
  }
});

test('a block that puts a file on a host keeps its id on the command that completes the file', () => {
  const lowered = lowerPlanIr({
    schema: 'plan-ir@1', item: 'i', handling: 'handled',
    blocks: [{ id: 'put', kind: 'STEP', call: { object: 'host0', method: 'shell', args: [], keywords: {}, file: { path: '/tmp/a.py', content: 'x = 1\n'.repeat(700) } }, description: '写脚本' }],
  }, ctx());
  assert.equal(lowered.ok, true, JSON.stringify(lowered));
  if (!lowered.ok) return;
  const blocks = lowered.payload.slots!.plan[0]!.data.blocks as Array<{ id: string; kind: string; call: { args: string[]; file?: unknown } }>;
  assert.ok(blocks.length > 1 && blocks.at(-1)!.id === 'put' && new Set(blocks.map((b) => b.id)).size === blocks.length);
  assert.ok(blocks.every((b) => b.kind === 'STEP' && b.call.file === undefined && b.call.args.length === 1));
});

const readPlan = (over: Record<string, unknown>): Record<string, unknown> => ({ schema: 'plan-ir@1', item: 'i', handling: 'handled', cleanup_mode: 'none',
  steps: [{ id: 'read', object: 'seat0', method: 'command', args: ['show widget'], keywords: {} }], expects: [{ after: 1, text: '设置成功', locator: { reference: QUOTE_REF, line_range: [2, 2] } }], ...over });

test('a locator may cut each hash of its reference to its leading characters; a spliced hash is refused with the closest references and never replaced', () => {
  const said = (reference: string) => lowerPlanIr(readPlan({ expects: [{ after: 1, text: '设置成功', locator: { reference } }] }), ctx());
  const short = said(`src:${'b'.repeat(12)}/kityminder@1/n/e1`);
  assert.ok(short.ok && short.payload.slots!.plan[0]!.quotes.every((quote) => quote.reference === QUOTE_REF), JSON.stringify(short));
  for (const wrong of [`src:${'b'.repeat(30)}${'c'.repeat(34)}/kityminder@1/n/e1`, `src:${'b'.repeat(7)}/kityminder@1/n/e1`]) {
    const refused = said(wrong);
    assert.ok(!refused.ok && refused.problems[0]!.code === 'quote_source_absent' && refused.problems[0]!.message.includes(`The closest: ${QUOTE_REF}`), JSON.stringify(refused));
  }
  const two = lowerPlanIr(readPlan({ expects: [{ after: 1, text: '设置成功', locator: { reference: `src:${'b'.repeat(8)}/n/x` } }] }), ctx({ knowledgeTexts: new Map([[`src:${'b'.repeat(64)}/n/x`, 'a'], [`src:${'b'.repeat(63)}c/n/x`, 'b']]) }));
  assert.ok(!two.ok && two.problems[0]!.message.includes('is short for 2 references'));
  const atom = lowerPlanIr(readPlan({ expects: [{ after: 1, text: '设置成功', locator: { atom_id: 'a1' } }] }), ctx());
  assert.ok(!atom.ok && atom.problems[0]!.message.includes("the author's record has a4"));
});

test('prose may name an address of the test environment; a command, an expected text and a host file may not', () => {
  const problems = (over: Record<string, unknown>) => assertNoLoweredLiterals(readPlan(over), { bed: ctx().bed }).map((p) => p.pointer);
  assert.deepEqual(problems({ steps: [{ object: 'seat0', method: 'command', args: ['show widget'], keywords: {}, description: '在 192.0.2.10 上看结果' }] }), []);
  assert.deepEqual(problems({ steps: [{ object: 'seat0', method: 'command', args: ['show widget 192.0.2.10'], keywords: {} }] }), ['/steps/0/args/0']);
  assert.deepEqual(problems({ expects: [{ after: 1, text: '192.0.2.10' }] }), ['/expects/0/text']);
  assert.deepEqual(problems({ steps: [{ object: 'host0', method: 'shell', args: [], keywords: {}, file: { path: '/tmp/x.py', content: 'connect("192.0.2.10")' } }] }), ['/steps/0/file/content']);
});

test('without another condition a binding takes a host on a segment of the device before one that needs a route back', () => {
  const bed = structuredClone(ctx().bed!);
  bed.devices.push({ name: 'server-far', type: 'server', ipv4: [{ family: 'ipv4', address: '198.51.100.5', value: 0xc6336405n, prefix: 24, subnet: '198.51.100.0/24' }], ipv6: [] } as never);
  const profile = { ...ctx().profile!, seats: [...ctx().profile!.seats, { object: 'far', device: 'server-far', ordinal: 2 }, { object: 'near', device: 'server0', ordinal: 3 }] };
  const sent = (binding: Record<string, unknown>) => {
    const lowered = lowerPlanIr(readPlan({ address_bindings: { rs: { role: 'backend_server', family: 'ipv4', ...binding } }, steps: [{ id: 'read', object: 'seat0', method: 'command', args: ['show widget ${addr:rs}'], keywords: {} }] }), ctx({ bed, profile }));
    return lowered.ok ? (lowered.payload.slots!.plan[0]!.data as { steps: Array<{ args: string[] }> }).steps[0]!.args[0] : JSON.stringify(lowered.problems);
  };
  assert.equal(sent({}), 'show widget 192.0.2.90');
  assert.equal(sent({ device: 'server-far' }), 'show widget 198.51.100.5');
});

test('an address that did not resolve is refused once; a line outside the command tree is said to be that, not a missing undo rule', () => {
  const inverses = (value: string | null | { unread: string | null }) => ({ requiredInverses: (operations: readonly { ptr: string }[]) => new Map(operations.map((operation) => [operation.ptr, value])) });
  const steps = [{ id: 'set', object: 'seat0', method: 'command', args: ['widget add ${addr:gone}'], keywords: {} }];
  const unresolved = lowerPlanIr(readPlan({ cleanup_mode: 'auto', address_bindings: { gone: { role: 'backend_server', family: 'ipv6' } }, steps }), ctx(inverses(null)));
  assert.ok(!unresolved.ok && !unresolved.problems.some((p) => p.code === 'cleanup_inverse_unknown') && unresolved.problems.some((p) => p.code === 'address_binding_unresolved'), JSON.stringify(unresolved));
  const unread = lowerPlanIr(readPlan({ cleanup_mode: 'auto', steps: [{ ...steps[0], args: ['widget ad pool1'] }] }), ctx(inverses({ unread: null })));
  assert.deepEqual(unread.ok ? [] : unread.problems.map((p) => p.code), ['command_not_in_tree']);
  // A writer is sent to manual_cleanup_blocks where one of the forms is taken there, and told that nothing helps where none is.
  const owed = (undo: { no_undo: string; forms: string[]; needs_none?: boolean }) => { const got = lowerPlanIr(readPlan({ cleanup_mode: 'auto', steps: [{ ...steps[0], args: ['widget add pool1'] }] }), ctx({ requiredInverses: (operations: readonly { ptr: string }[]) => new Map(operations.map((operation) => [operation.ptr, undo])) })); return got.ok ? [] : got.problems.map((p) => [p.code, p.message]); };
  assert.deepEqual(owed({ no_undo: 'x', forms: ['no widget add', 'no widget add pool1'] }), [['cleanup_inverse_unknown', 'set (widget add pool1): its undo command has more than one form in the locked tree, such as "no widget add" and "no widget add pool1", and the program does not choose. Write the one that undoes this line into manual_cleanup_blocks, with cleanup_mode "manual"']]);
  assert.deepEqual(owed({ no_undo: 'the declared pair gives no single command', forms: [] }), [['cleanup_inverse_unknown', 'set (widget add pool1): the declared pair gives no single command']]);
  assert.deepEqual(owed({ no_undo: 'the product gives none. The plan gives it', forms: [], needs_none: true }), [], 'the plan needs none for it, and is not refused without it');
  // Where the tree knows the command and leaves the line open, the reason is said and not that the tree has no such command.
  const open = lowerPlanIr(readPlan({ cleanup_mode: 'auto', steps: [{ ...steps[0], args: ['widget add pool1'] }] }), ctx(inverses({ unread: '/commands/widget/add reads its arguments in 2 ways: a | b' })));
  assert.deepEqual(open.ok ? [] : open.problems.map((p) => [p.code, p.message]), [['command_not_settled', 'set (widget add pool1): /commands/widget/add reads its arguments in 2 ways: a | b. So nothing can be said of its undo command']]);
});

test('the undo that the lowering asks for is taken from the writer, also where a rule of the product names one', () => {
  const policy = { ...ctx().policy!, inverse_rules: [{ source_prefix: '/commands/widget', inverse_prefix: '/commands/no/widget' }, { source_prefix: '/commands/no/widget', inverse_prefix: '/commands/widget' }] };
  const requiredInverses = (operations: readonly { ptr: string }[]) => new Map(operations.map((operation) => [operation.ptr, { no_undo: 'x', forms: ['widget add pool1', 'widget add pool1 80'] }]));
  const run = (over: Record<string, unknown>) => lowerPlanIr(readPlan({ steps: [{ id: 'gone', object: 'seat0', method: 'command', args: ['no widget add pool1'], keywords: {} }], ...over }), ctx({ policy, requiredInverses }));
  const asked = run({ cleanup_mode: 'auto' }), given = run({ cleanup_mode: 'manual', manual_cleanup_blocks: [{ step_or_block_id: 'gone', call: { object: 'seat0', method: 'command', args: ['widget add pool1 80'], keywords: {} }, reason: 'x', rationale: 'x' }] });
  assert.deepEqual(asked.ok ? [] : asked.problems.map((p) => [p.code, p.message.includes('manual_cleanup_blocks')]), [['cleanup_inverse_unknown', true]]);
  assert.deepEqual(given.ok ? (given.payload.slots!.plan[0]!.data as { steps: Array<{ args: string[] }> }).steps.map((step) => step.args[0]) : given.problems, ['no widget add pool1', 'widget add pool1 80']);
});

test('a device command counts for the undo whatever its block is for, and an undo by hand of a call that is no device command is sent as it is', () => {
  const undo = new Map([['widget add a', 'no widget add a'], ['widget feature on', 'widget feature off']]);
  // As the replay of the plan answers: of the lines that need an undo what it is, and of a line that the tree does not read that alone.
  const requiredInverses = (operations: readonly { ptr: string; line: string }[]) => { const unread = operations.filter(({ line }) => line === 'widget ad a'); return new Map<string, string | { unread: null }>(unread.length ? unread.map(({ ptr }) => [ptr, { unread: null }]) : operations.flatMap(({ ptr, line }) => (undo.has(line) ? [[ptr, undo.get(line)!]] : []))); };
  const device = (line: string) => ({ object: 'seat0', method: 'command', args: [line], keywords: {} }), host = (line: string) => ({ ...device(line), object: 'host0', method: 'shell' });
  const cleanup = (plan: Record<string, unknown>, ...byHand: Array<[string, { args: string[] }]>) => { const result = lowerPlanIr(readPlan({ cleanup_mode: 'manual', manual_cleanup_blocks: byHand.map(([step_or_block_id, call]) => ({ step_or_block_id, call })), ...plan }), ctx({ requiredInverses })); assert.ok(result.ok, JSON.stringify(result)); const { steps, blocks } = result.payload.slots!.plan[0]!.data as any; return [...steps, ...blocks].filter((row) => row.cleanup).map((row) => (row.call ?? row).args[0]); };
  assert.deepEqual(cleanup({ steps: [{ id: 'a', ...device('widget add a') }, { id: 'free', ...device('widget pool add p') }, { id: 'host', ...host('touch /tmp/x') }] }, ['free', host('rm /tmp/y')], ['host', host('rm /tmp/x')]), ['rm /tmp/x', 'rm /tmp/y', 'no widget add a']);
  const see = (id: string, line: string) => ({ id, kind: 'OBSERVE_ASSERT', call: device(line), assertions: [{ id: `${id}_x`, locator: { atom_id: 'a4' } }] }), blocks = [{ id: 'a', kind: 'CONFIG', call: device('widget add a') }, see('on', 'widget feature on'), see('shown', 'show widget')];
  assert.deepEqual(cleanup({ blocks }), ['widget feature off', 'no widget add a']);
  assert.deepEqual(cleanup({ blocks }, ['on', device('widget feature off now')]), ['widget feature off now', 'no widget add a'], 'the undo by hand stands where that of the program would');
  assert.deepEqual(cleanup({ blocks: [...blocks, see('odd', 'widget ad a')] }), ['widget feature off', 'no widget add a'], 'a line that the tree does not read in an observation is for the check of the commands');
});

test('a binding that shares a subnet with one that has no address says so, and one that names no binding says that', () => {
  const steps = [{ object: 'seat0', method: 'command', args: ['show widget ${addr:vip}'], keywords: {} }], problems = (address_bindings: Record<string, unknown>) => { const lowered = lowerPlanIr(readPlan({ address_bindings, steps }), ctx()); return lowered.ok ? [] : lowered.problems.filter((p) => p.pointer.endsWith('/same_subnet_as')).map((p) => p.message); };
  const vip = { role: 'dut_interface', family: 'ipv4', same_subnet_as: 'gone' };
  assert.deepEqual(problems({ gone: { role: 'backend_server', family: 'ipv4', device: 'no-such-device' }, vip }), ['same_subnet_as target gone has no address either: see the problem at /address_bindings/gone']);
  assert.deepEqual(problems({ vip }), ['same_subnet_as target gone is not declared in address_bindings']);
});

test('a binding that names what the inventory does not have is refused with the place, what stands there and the names there are', () => {
  const refused = (spec: Record<string, unknown>, key = 'a') => {
    const lowered = lowerPlanIr(readPlan({ address_bindings: { [key]: { family: 'ipv4', ...spec } }, steps: [{ object: 'seat0', method: 'command', args: ['show widget'], keywords: {} }] }), ctx());
    return lowered.ok ? null : lowered.problems.map((p) => [p.pointer, p.message]);
  };
  assert.deepEqual(refused({ role: 'dut_interface', device: 'nobody' }), [['/address_bindings/a/device', 'device received "nobody"; the inventory has for dut_interface: dut0']]);
  assert.deepEqual(refused({ role: 'client_host', device: 'dut0' }), [['/address_bindings/a/device', 'device received "dut0", a load-balancer; the inventory has for client_host: client0, server0']]);
  assert.deepEqual(refused({ role: 'backend_server', device: 'client0', service: { proto: 'tcp', port: 80 } }), [['/address_bindings/a/device', 'device received "client0", a client; the inventory has for backend_server with a registered service: server0']]);
  assert.deepEqual(refused({ role: 'client_host', exclude_seats: ['client0', 'clientO'] }), [['/address_bindings/a/exclude_seats/1', 'received "clientO"; the inventory has: dut0, client0, server0']]);
  assert.deepEqual(refused({ role: 'backend_server', service: { proto: 'tcp', port: 8080 } }), [['/address_bindings/a/service', 'SOURCE_ABSENT: no registered service address matches tcp/8080 (ipv4); the inventory registers: tcp/80 on server0, 192.0.2.90']]);
  // An address of another role than custom was not read, and the binding took the address of some host.
  assert.deepEqual(refused({ role: 'client_host', literal: '198.51.100.9' }), [['/address_bindings/a/literal', 'literal received "198.51.100.9"; it is read with the role custom only, and role received "client_host"']]);
  assert.deepEqual([{}, { literal: 'pool1' }, { literal: '198.51.100.9', family: 'ipv6' }].map((spec) => refused({ role: 'custom', ...spec })), [
    [['/address_bindings/a/literal', 'missing; the role custom takes the address that stands in literal']],
    [['/address_bindings/a/literal', 'literal received "pool1", which is no address']],
    [['/address_bindings/a/literal', 'literal received "198.51.100.9", an address of ipv4, and family received "ipv6"']],
  ]);
  assert.deepEqual(refused({ role: 'client_host' }, 'my-client'), [['/address_bindings/my-client', 'the key "my-client" cannot stand in ${addr:<key>}: a key has letters, digits and _ only']]);
  for (const spec of [{ role: 'client_host', device: 'server0' }, { role: 'client_host', exclude_seats: ['client0'] }, { role: 'custom', literal: '198.51.100.9' }, { role: 'backend_server', device: 'server0', service: { proto: 'tcp', port: 80 } }]) assert.equal(refused(spec), null, JSON.stringify(spec));
});

test('the first call of a case to each shell of a test host is preceded by one that widens its terminal, and positions still mean the steps as written', () => {
  const step = (object: string, method: string, line: string) => ({ object, method, args: [line], keywords: {} });
  const flat = lowerWhole(readPlan({ steps: [step('seat0', 'command', 'show widget'), step('host0', 'shell', 'a'), step('host0', 'shell', 'b')], expects: [{ after: 3, text: 'x', locator: { atom_id: 'a4' } }, { after: 1, text: 'y', locator: { atom_id: 'a4' } }] }), ctx());
  const data = (flat.ok ? flat.payload.slots!.plan[0]!.data : {}) as { steps: Array<{ args: string[]; description?: string }>; expects: Array<{ after: number }> };
  assert.deepEqual(data.steps.map((s) => s.args[0]), ['show widget', HOST_WIDTH_LINE, 'a', 'b'], JSON.stringify(flat));
  assert.deepEqual(data.expects.map((e) => e.after), [4, 1]);
  const call = (line: string) => ({ object: 'host0', method: 'shell', args: [line], keywords: {} });
  const blocks = lowerWhole(readPlan({ steps: undefined, expects: undefined, blocks: [{ id: 'w', kind: 'STEP', call: { ...call(''), args: [], file: { path: '/tmp/x.py', content: 'print(1)\n' } } }, { id: 'r', kind: 'STEP', call: call('b') }] }), ctx());
  const rows = (blocks.ok ? blocks.payload.slots!.plan[0]!.data : {}) as { blocks: Array<{ id: string; call: { args: string[] } }> };
  assert.deepEqual([rows.blocks[0]!.id, rows.blocks[0]!.call.args[0], rows.blocks.at(-1)!.call.args[0], rows.blocks.filter((b) => b.call.args[0] === HOST_WIDTH_LINE).length], ['w_width', HOST_WIDTH_LINE, 'b', 1], JSON.stringify(blocks));
});

test('a command the product declares without undo needs no cleanup, and its neighbour still does', () => {
  const policy = { ...ctx().policy!, no_undo: [{ command_prefix: '/commands/reset/counters' }] };
  const run = (line: string, over: Record<string, unknown> = {}) => lowerPlanIr(readPlan({ cleanup_mode: 'auto', steps: [{ id: 's', object: 'seat0', method: 'command', args: [line], keywords: {} }], ...over }), ctx({ policy }));
  const free = run('reset counters widget');
  assert.ok(free.ok && (free.payload.slots!.plan[0]!.data as { steps: unknown[] }).steps.length === 1, JSON.stringify(free));
  assert.deepEqual(((owed) => (owed.ok ? [] : owed.problems.map((p) => p.code)))(run('reset widgets')), ['cleanup_inverse_unknown']);
});

test('a file has its text and a name under /tmp, and a plan of an earlier pack that carries a compressed tool still reads as that', () => {
  const step = (file: Record<string, unknown>) => readPlan({ steps: [{ id: 't', object: 'host0', method: 'shell', args: [], keywords: {}, file: { path: '/tmp/x_h2.py', ...file } }], expects: [{ after: 1, text: 'x', locator: { atom_id: 'a4' } }] });
  const refusal = (file: Record<string, unknown>) => { const got = lowerPlanIr(step(file), ctx()); return got.ok ? '' : got.problems.map((p) => p.message).join(' '); };
  for (const file of [{}, { tool: 'h2peer' }, { content: '' }]) assert.match(refusal(file), /file\.content is the full text of the file/);
  assert.match(refusal({ content: 'x', path: '/etc/x' }), /directly under \/tmp/); assert.equal(refusal({ content: 'x = 1' }), '');
  const lines = ['printf %s H4sIAAAA >/tmp/x_h2.py.b64', "printf %s BBBB >>/tmp/x_h2.py.b64 && base64 -d </tmp/x_h2.py.b64 | gzip -d >/tmp/x_h2.py && rm -f /tmp/x_h2.py.b64 && python3 -m py_compile /tmp/x_h2.py && printf 'FILE_%s\\n' OK"];
  assert.match(hostFileTexts(lines.map((line) => ({ object: 'host0', line })))[1]!, /^write \/tmp\/x_h2\.py, a tool of /);
});

test('the scripts of a plan are lowered as they are written, with the addresses of the plan in them', () => {
  const c = ctx(), script = { name: 'ask.py', purpose: '向 192.0.2.10 发请求', program: "import sys\nprint('${addr:vip}', f'{1:>3}', '$HOME')\n" };
  const ir = { schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't', steps: [{ object: 'seat0', method: 'command', args: ['show widget'], keywords: {} }], expects: [], address_bindings: { vip: { role: 'custom', family: 'ipv4', literal: '203.0.113.7' } }, scripts: [script] };
  const lowered = lowerPlanIr(ir, c); assert.ok(lowered.ok, JSON.stringify(lowered));
  assert.deepEqual((lowered.payload.slots!.plan[0]!.data as any).scripts, [{ ...script, program: "import sys\nprint('203.0.113.7', f'{1:>3}', '$HOME')\n" }]);
  assert.equal(Object.hasOwn((lowerPlanIr({ ...ir, scripts: undefined }, c) as any).payload.slots.plan[0].data, 'scripts'), false);
  const refused = (program: string) => { const result = lowerPlanIr({ ...ir, scripts: [{ ...script, program }] }, c); return result.ok ? [] : result.problems.map((problem) => [problem.code, problem.pointer]); };
  assert.deepEqual(refused("print('${addr:other}')"), [['address_binding_unresolved', '/scripts/0/program']]);
  assert.deepEqual(refused("print('192.0.2.10')"), [['forbidden_bed_literal', '/scripts/0/program']]);
});

test('a plan whose texts were not put in is refused with the file that has them, and the field list of a writer asks for neither text', () => {
  const file = { object: 'host0', method: 'shell', args: [], keywords: {}, file: { path: '/tmp/a.py', from: 'peer.py' } }, ask = { name: 'ask.py', purpose: '用途' };
  const refused = (ir: Record<string, unknown>) => { const result = lowerPlanIr(readPlan(ir), ctx()); return result.ok ? [] : result.problems.map((p) => [p.code, p.pointer, p.message]); };
  assert.deepEqual(refused({ scripts: [{ ...ask, program: 'print(1)' }, ask, { purpose: '用途' }], steps: [file] }), [
    ['host_file_invalid', '/steps/0/file', 'the text of "peer.py", the file beside the plan that file.from names, was not put into this plan'],
    ['script_invalid', '/scripts/1', 'the program of "ask.py" was not put into this plan: a script without program is the file of its name beside the plan'],
    ['script_invalid', '/scripts/2', 'the program of a script without a name was not put into this plan: a script without program is the file of its name beside the plan']]);
  assert.deepEqual(refused({ steps: undefined, expects: undefined, blocks: [{ id: 'put', kind: 'STEP', call: file }] }).map((row) => row.slice(0, 2)), [['host_file_invalid', '/blocks/0/call/file']]);
  assert.deepEqual(refused({ steps: [{ ...file, file: { ...file.file, content: 'x = 1' } }] }), [], 'a text that is in the plan is enough');
  const schema = BASE_IR_SCHEMA as any;
  assert.deepEqual([schema.properties.scripts.items.required, schema.$defs.hostFile.required, Object.keys(schema.$defs.hostFile.properties)], [['name', 'purpose'], ['path'], ['path', 'content', 'from']]);
});

test('only a runner that runs scripts gives a writer a place for them', () => {
  const profile = ctx().profile!, enabled = [{ object: 'seat0', method: 'command', parameters: [{ name: 'cli', kind: 'positional_only', required: true }] }];
  const has = (script_methods?: Array<{ object: string; method: string }>) => Object.hasOwn(specializePlanIrSchema(BASE_IR_SCHEMA as Record<string, unknown>, profile, { enabled, block_model: { ...(script_methods ? { script_methods } : {}) } }).properties as object, 'scripts');
  assert.deepEqual([has(), has([{ object: 'bench', method: 'launch' }]), has([{ object: 'seat0', method: 'command' }])], [false, false, true]);
});

/** ctx() of a runner that also runs scripts. */
const scripted = (): PlanLoweringContext => { const c = ctx(); c.profile!.allowed.push({ object: 'bench', method: 'launch', parameters: { host: 'script_host', script: 'script_name', args: 'script_argument', timeout: 'runner_option' } }); return c; };
const lowered = (ir: Record<string, unknown>, c = scripted()) => { const result = lowerWhole({ schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't', expects: [], scripts: [{ name: 'ask.py', purpose: '用途', program: 'print(1)' }], ...ir }, c); assert.ok(result.ok, JSON.stringify(result)); return result.payload.slots!.plan[0]!.data as any; };

test('the arguments of a script are written so that a cell of the workbook can hold them, with the words they had', () => {
  const run = (args: unknown[], keywords: Record<string, string | number> = {}) => { const [step] = lowered({ steps: [{ object: 'bench', method: 'launch', args, keywords }] }).steps; return [step.args, step.keywords]; };
  assert.deepEqual(run(['client0', 'ask.py', '3 "a b"'], { timeout: 5 }), [['client0', 'ask.py', '3 "a b"'], { timeout: 5 }]);
  assert.deepEqual(run(['client0', 'ask.py', `'{"a": 1, "b": 2}' it`]), [['client0', 'ask.py', '"{\\"a\\": 1, \\"b\\": 2}" it'], {}]);
  assert.deepEqual(run(['client0', 'ask.py', 'http://192.0.2.1/?a=1 20'].map((arg) => arg.replace('192.0.2.1', 'example.test')), { timeout: 5 }), [['client0', 'ask.py', 'http://example.test/?a=1 20'], { timeout: 5 }], 'the workbook writer quotes a text that begins like a=b');
  assert.deepEqual(run(['client0', 'ask.py'], { args: '18612' }), [['client0', 'ask.py', '18612'], {}], 'a number given by name would reach the script as another type');
  assert.deepEqual(run(['client0', 'ask.py']), [['client0', 'ask.py'], {}]);
  assert.deepEqual(run(['client0', 'ask.py', 'x'], { args: 'y' }), [['client0', 'ask.py', 'x'], { args: 'y' }], 'two texts for one parameter are left for the check of the call');
});

test('the host and the script are the first two arguments by place, whatever way the writer gave them', () => {
  const run = (args: unknown[], keywords: Record<string, string | number> = {}, method = 'launch') => { const c = scripted(); c.profile!.allowed.push({ object: 'bench', method: 'printed', parameters: { host: 'script_host', script: 'script_name', wait: 'runner_option' } }); const [step] = lowered({ steps: [{ object: 'bench', method, args, keywords }] }, c).steps; return [step.args, step.keywords]; };
  assert.deepEqual(run(['client0'], { script: 'ask.py', args: '18612', timeout: 5 }), [['client0', 'ask.py', '18612'], { timeout: 5 }]);
  assert.deepEqual(run([], { args: '3 x', script: 'ask.py', host: 'client0' }), [['client0', 'ask.py', '3 x'], {}]);
  assert.deepEqual(run([], { host: 'client0', script: 'ask.py', args: 'a=1 b' }), [['client0', 'ask.py', 'a=1 b'], {}]);
  assert.deepEqual(run([], { host: 'client0', script: 'ask.py', wait: 5 }, 'printed'), [['client0', 'ask.py'], { wait: 5 }]);
  assert.deepEqual(run(['client0', 'ask.py', '3 x', '40']), [['client0', 'ask.py', '3 x'], { timeout: 40 }], 'what stands behind the arguments by place is a limit of the call');
  assert.deepEqual(run(['client0', 'ask.py', '5'], {}, 'printed'), [['client0', 'ask.py'], { wait: 5 }]);
  assert.deepEqual(run(['client0', 'ask.py', '3 x', '40'], { timeout: 5 }), [['client0', 'ask.py', '3 x', '40'], { timeout: 5 }]);
  for (const [args, keywords] of [[['ask.py'], { host: 'client0' }], [[], { script: 'ask.py' }], [['client0', 'ask.py'], { script: 'ask.py' }]] as const) assert.deepEqual(run([...args], { ...keywords }), [args, keywords], 'a call that lacks an argument or gives one twice is left for the check of the call');
});

test('a recorded address names its parameter in the plan as it is sent, behind the steps the program puts in', () => {
  const address_bindings = { vip: { role: 'custom', family: 'ipv4', literal: '203.0.113.7', author_case_literal: '198.51.100.5' } };
  const shell = { object: 'host0', method: 'shell', args: ['probe ${addr:vip}'], keywords: {} }, file = { object: 'host0', method: 'shell', args: [], keywords: {}, file: { path: '/tmp/a.py', content: 'x = 1\n'.repeat(700) } };
  const bench = (args: string[], keywords = {}) => ({ object: 'bench', method: 'launch', args, keywords });
  const rows = (data: any): Array<[string, unknown]> => data.recomposition.rebindings.map((row: any) => { const at = row.slot.replace(/#\d+$/, '').split('/').slice(1).reduce((node: any, key: string) => node?.[key], data); return [row.slot, at]; });
  const steps = [file, shell, bench(['client0', 'ask.py', '${addr:vip} 80']), bench(['client0', 'ask.py', '--to=x ${addr:vip}'])];
  const flat = rows(lowered({ address_bindings, steps }));
  assert.equal(flat.length, 3); assert.deepEqual(flat.map(([slot]) => slot.replace(/^\/steps\/\d+/, '')), ['/args/0#0', '/args/2#0', '/args/2#0']);
  for (const [slot, text] of flat) assert.ok(typeof text === 'string' && text.includes('203.0.113.7'), `${slot} ${String(text)}`);
  const blocks = rows(lowered({ address_bindings, steps: undefined, expects: undefined, blocks: [{ kind: 'SLEEP', id: 'w' }, ...steps.map((call, i) => ({ kind: 'STEP', id: `b${i}`, call }))] }));
  assert.equal(blocks.length, 3); for (const [slot, text] of blocks) assert.ok(slot.startsWith('/blocks/') && typeof text === 'string' && text.includes('203.0.113.7'), `${slot} ${String(text)}`);
});

test('every step of the plan as it is sent is read back as a place in the file of its writer, and one the program put in says so', () => {
  const c = scripted(); c.policy!.inverse_rules.push({ source_prefix: '/commands/widget/pool', inverse_prefix: '/commands/no/widget/pool', leading_parameters: 1 }); c.runnerCleanup = null;
  const locator = { atom_id: 'a4' }, device = (line: string) => ({ object: 'seat0', method: 'command', args: [line], keywords: {}, author_step_refs: ['a1'] }), host = (line: string) => ({ object: 'host0', method: 'shell', args: [line], keywords: {} });
  const calls = [{ ...device('widget health p1 5'), precondition_locator: locator }, { ...host(''), args: [], file: { path: '/tmp/a.py', content: 'x = 1\n'.repeat(700) } }, { object: 'bench', method: 'launch', args: ['client0'], keywords: { script: 'ask.py', args: '18612', timeout: 5 } }, device('widget custom-thing'), host('probe ${addr:vip}')];
  const shared = { cleanup_mode: 'manual', address_bindings: { vip: { role: 'custom', family: 'ipv4', literal: '203.0.113.7', author_case_literal: '198.51.100.5' } }, slot_bindings: [{ slot: 'e1', assertions: ['1'] }], manual_cleanup_blocks: [{ step_or_block_id: 'step_4', call: { ...device('clear custom-thing'), author_step_refs: undefined }, author_step_refs: ['a1'], reason: 'r', rationale: 'r' }] };
  const whole = (ir: Record<string, unknown>) => { const result = lowerWhole({ schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't', scripts: [{ name: 'ask.py', purpose: '用途', program: 'print(1)' }], ...shared, ...ir }, c); assert.ok(result.ok, JSON.stringify(result)); return { payload: result.payload, data: result.payload.slots!.plan[0]!.data as any, place: writtenPlaces(result.payload)! }; }, shown = ({ pointer, added, line }: WrittenPlace) => [pointer, ...(added === undefined ? [] : [added]), ...(line === undefined ? [] : [line])];

  const flat = whole({ steps: calls, expects: [{ after: 5, locator }, { after: 1, text: '成功', locator }] });
  const parts = flat.data.steps.filter((step: any) => step.args[0].startsWith('printf %s')).length - 1; assert.ok(parts > 0);
  assert.deepEqual(flat.data.steps.map((_: unknown, i: number) => shown(flat.place(`/steps/${i}/args/0`))), [
    ['/steps/0/args/0'], ['/steps/1', 'in front of this one to widen the terminal of its host'], ...Array.from({ length: parts }, () => ['/steps/1/file', 'to carry a part of this file']), ['/steps/1/file'], ['/steps/2/args/0'], ['/steps/3/args/0'], ['/steps/4/args/0'],
    ['/manual_cleanup_blocks/0/call/args/0'], ['/steps/0/args/0', 'to undo this command', 'no widget health p1']]);
  const last = flat.data.steps.length - 1, bench = flat.data.steps.findIndex((step: any) => step.object === 'bench');
  for (const [sent, written] of [[`/steps/${bench}/args/1`, '/steps/2/keywords/script'], [`/steps/${bench}/args/2`, '/steps/2/keywords/args'], [`/steps/${bench}/keywords/timeout`, '/steps/2/keywords/timeout'], ['/steps/0/precondition_source/text', '/steps/0/precondition_locator'], [`/steps/${last - 1}/author_step_refs/0`, '/manual_cleanup_blocks/0/author_step_refs/0'], [`/steps/${last}/method`, '/steps/0/method'], [`/steps/${last}/keywords/context`, '/steps/0'],
    ['/expects/0/quote/reference', '/expects/0/locator'], ['/expects/0/text', '/expects/0/locator'], ['/expects/1/text', '/expects/1/text'], ['/expects/1/after', '/expects/1/after'], ['/quotes/0/text', '/steps/0/precondition_locator'], ['/replacements/0', '/address_bindings/vip/author_case_literal'], ['/recomposition/rebindings/0', '/address_bindings/vip/author_case_literal'], ['/recomposition/slots/0/assertions/0', '/slot_bindings/0/assertions/0'], ['/recomposition', '/slot_bindings'],
    ['/steps', '/steps'], ['/scripts/0/program', '/scripts/0/program'], ['/item', '/item'], ['', ''], ['/entries/3/quote', '/entries/3/quote']] as const) assert.equal(flat.place(sent).pointer, written, sent);

  const rows = [...calls.map((call, i) => { const { author_step_refs, precondition_locator: _, ...made } = call as Record<string, unknown>; return { id: `b${i}`, kind: i === 0 || i === 3 ? 'CONFIG' : 'STEP', call: made, ...(author_step_refs ? { author_step_refs } : {}) }; }), { id: 'same', kind: 'CAPTURE_COMPARE', locator }, { id: 'see', kind: 'OBSERVE_ASSERT', call: host('ss -tln'), assertions: [{ id: 'x1', locator }, { id: 'x2', literal: '设置', locator }] }];
  const blocks = whole({ blocks: rows, criteria: [{ id: 'k1', locator }], block_context: { preconditions: [], causal_links: [{ from: 'b0', to: 'see', locator }], responders: [{ output: 'see', quote: { reference: 'x' } }] }, manual_cleanup_blocks: [{ ...shared.manual_cleanup_blocks[0]!, step_or_block_id: 'b3' }] }), named = blocks.data.blocks as Array<{ id: string }>;
  const at = (id: string, tail = '') => shown(blocks.place(`/blocks/${named.findIndex((block) => block.id === id)}${tail}`));
  assert.deepEqual([at('b1_width', '/call/args/0'), at('b1_part1', '/call/args/0'), at('b1', '/call/args/0'), at('b2', '/call/args/1'), at('same', '/quote/text'), at('see', '/assertions/0/quote/text'), at('see', '/assertions/0/text'), at('see', '/assertions/1/text'), at('cleanup_b0', '/call/args/0'), at('cleanup_b3', '/call/args/0')], [
    ['/blocks/1', 'in front of this one to widen the terminal of its host'], ['/blocks/1/call/file', 'to carry a part of this file'], ['/blocks/1/call/file'], ['/blocks/2/call/keywords/script'], ['/blocks/5/locator'], ['/blocks/6/assertions/0/locator'], ['/blocks/6/assertions/0/locator'], ['/blocks/6/assertions/1/literal'], ['/blocks/0/call/args/0', 'to undo this command', 'no widget health p1'], ['/manual_cleanup_blocks/0/call/args/0']]);
  for (const [sent, written] of [['/criteria/0/quote', '/criteria/0/locator'], ['/criteria/0/literal', '/criteria/0/literal'], ['/block_context/causal_links/0/quote/text', '/block_context/causal_links/0/locator'], ['/block_context/responders/0/quote/text', '/block_context/responders/0/quote/text']] as const) assert.equal(blocks.place(sent).pointer, written);
  assert.deepEqual(['/criteria/0/quote/text', '/replacements/0', '/steps/2/args/0', '/criteria/0/id', '/expects/1/text'].map((sent) => flat.place(sent).made), ['quote', 'replacements', 'args', undefined, undefined], 'the field that is sent in the place of the written one');
  assert.equal(writtenPlaces({}), undefined);
});
