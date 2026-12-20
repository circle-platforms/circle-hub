import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BASE_IR_SCHEMA, assertNoLoweredLiterals, deriveInverseCommand, lowerPlanIr, specializePlanIrSchema, type PlanLoweringContext } from './index.ts';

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

test('assertNoLoweredLiterals rejects RFC 3849 literals, bed IPs, runtime fields, quote.text, and rule-derivable manual cleanup', () => {
  const c = ctx();
  const base = { schema: 'plan-ir@1', item: 'i1', handling: 'handled', text: 'plan', steps: [{ object: 'seat0', method: 'command', args: ['widget vip 2001:0DB8::1'], keywords: {} }], expects: [] };
  assert.deepEqual(assertNoLoweredLiterals({ ...base, bucket: 'bed-a', scope_root: ROOT, steps: [{ object: 'seat0', method: 'command', args: ['widget vip 192.0.2.10'], keywords: {} }], expects: [{ after: 1, quote: { reference: QUOTE_REF, text: 'x' }, locator: { atom_id: 'a4' } }] }, { bed: c.bed, policy: c.policy }).map((p) => p.code).sort(),
    ['forbidden_bed_literal', 'forbidden_quote_literal', 'forbidden_runtime_metadata', 'forbidden_runtime_metadata']);
  assert.ok(assertNoLoweredLiterals(base, { bed: c.bed }).some((p) => p.code === 'forbidden_rfc3849_literal'));
  assert.ok(assertNoLoweredLiterals({ schema: 'plan-ir@1', item: 'i1', handling: 'handled', text: 'm', cleanup_mode: 'manual', steps: [{ id: 's1', object: 'seat0', method: 'command', args: ['widget health pool1 5'], keywords: {} }], expects: [], manual_cleanup_blocks: [{ step_or_block_id: 's1', call: { object: 'seat0', method: 'command', args: ['no widget health pool1'], keywords: {} }, reason: 'x', rationale: 'y' }] }, { policy: c.policy }).some((p) => p.code === 'manual_cleanup_not_allowed'));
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
  assert.equal(data.expects[0].text, '健康检查');
  assert.deepEqual(plan.quotes, [{ reference: QUOTE_REF, text: '健康检查' }]);
  assert.equal(data.recomposition.case_id, 'case-1');

  // Missing IPv6 candidate fails closed explicitly.
  const noV6 = lowerPlanIr({ schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't', address_bindings: { v6: { role: 'dut_interface', family: 'ipv6' } }, steps: [], expects: [] }, ctx());
  assert.equal(noV6.ok, false);
  assert.equal(noV6.problems[0]?.code, 'address_binding_unresolved');

  // Guarded manual mode succeeds only when rule cannot derive inverse, emitting review_flags status='unconfirmed'.
  const manual = lowerPlanIr({ schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't', cleanup_mode: 'manual', steps: [{ id: 'custom1', object: 'seat0', method: 'command', args: ['widget custom-thing'], keywords: {} }], expects: [{ after: 1, locator: { atom_id: 'a4' } }], manual_cleanup_blocks: [{ step_or_block_id: 'custom1', call: { object: 'seat0', method: 'command', args: ['clear custom-thing'], keywords: {} }, reason: '无规则覆盖', rationale: '手工清除' }] }, ctx());
  assert.equal(manual.ok, true);
  if (manual.ok) assert.deepEqual(manual.review_flags, [{ block_id: 'cleanup_custom1', code: 'manual_inverse_unverified', status: 'unconfirmed', reason: '无规则覆盖' }]);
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

  // Non-server host or unregistered interface IP does not qualify.
  for (const port of [9090, 9091]) {
    const miss = lowerPlanIr(
      {
        schema: 'plan-ir@1',
        item: 'b-nonserver',
        handling: 'handled',
        text: 'nonserver',
        address_bindings: { target: { role: 'backend_server', family: 'ipv4', service: { proto: 'tcp', port } } },
        steps: [{ object: 'host0', method: 'shell', args: ['echo ${addr:target}'], keywords: {} }],
        expects: [{ after: 1, locator: { atom_id: 'a4' } }],
      },
      c,
    );
    assert.equal(miss.ok, false);
    if (!miss.ok) {
      assert.equal(miss.problems.length, 1);
      assert.equal(miss.problems[0]?.pointer, '/address_bindings/target/service');
    }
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
    }
  }
});

test('shared author_case_literal accepts identical target IP and rejects distinct target IPs regardless of variable naming order', () => {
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

  // Same author_case_literal mapped to two distinct target IPs fails at /address_bindings/late/author_case_literal under both naming orders.
  for (const [left, right] of [['early', 'late'], ['late', 'early']] as const) {
    const conflict = lowerPlanIr(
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
    assert.equal(conflict.ok, false);
    if (!conflict.ok) {
      assert.equal(conflict.problems.length, 1, JSON.stringify(conflict.problems));
      assert.equal(conflict.problems[0]?.code, 'address_binding_unresolved');
      assert.equal(conflict.problems[0]?.pointer, '/address_bindings/late/author_case_literal');
    }
  }
});

test('expects[].op supports equals and preserves it through lowerPlanIr and BASE_IR_SCHEMA', () => {
  const schema = BASE_IR_SCHEMA as any;
  assert.deepEqual(schema.properties.expects.items.properties.op.enum, ['not_found', 'equals']);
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
  assert.deepEqual(ids, ['b_custom_a', 'b_custom_b', 'cleanup_b_custom_a', 'cleanup_b_custom_b']);
  assert.deepEqual(
    blocks.filter((b) => b.cleanup).map((b) => [b.id, b.call.args[0]]),
    [['cleanup_b_custom_a', 'clear custom-a'], ['cleanup_b_custom_b', 'clear custom-b']],
  );
  assert.deepEqual(out.review_flags, [
    { block_id: 'cleanup_b_custom_a', code: 'manual_inverse_unverified', status: 'unconfirmed', reason: '无规则覆盖A' },
    { block_id: 'cleanup_b_custom_b', code: 'manual_inverse_unverified', status: 'unconfirmed', reason: '无规则覆盖B' },
  ]);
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
  // Manual cleanup for b_custom + reverse-order auto-derived cleanups for uncovered b_toggle and b_health (b_pool is runner-covered, b_show is read-only).
  assert.deepEqual(
    blocks.filter((b) => b.cleanup).map((b) => [b.id, b.call.args[0]]),
    [
      ['cleanup_b_custom', 'clear custom-thing'],
      ['cleanup_b_toggle', 'widget feature off 192.0.2.74'],
      ['cleanup_b_health', 'no widget health p1'],
    ],
  );
  assert.deepEqual(out.review_flags, [
    { block_id: 'cleanup_b_custom', code: 'manual_inverse_unverified', status: 'unconfirmed', reason: '无规则覆盖' },
  ]);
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

  const offSubnet = ctx();
  offSubnet.bed!.services.push({ host: 'server0', ip: '192.0.2.10', proto: 'tcp', port: 9 });
  assert.equal(lineOf(loweredLine({ server }, offSubnet, 'echo ${addr:server}')), 'echo 192.0.2.90');
  refused(loweredLine(relate(router, server, false), withRouter([{ host: 'server0', ip: '192.0.2.10', proto: 'tcp', port: 9 }])));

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

function evidenceOf(out: ReturnType<typeof loweredLine>): { steps: string[]; replacements: unknown; rebindings: unknown } {
  assert.equal(out.ok, true, JSON.stringify(out));
  if (!out.ok) return { steps: [], replacements: [], rebindings: [] };
  const data = out.payload.slots!.plan[0].data as { steps: Array<{ args: string[] }>; replacements: unknown; recomposition: { rebindings: unknown } };
  return { steps: data.steps.map((step) => step.args[0]!), replacements: data.replacements, rebindings: data.recomposition.rebindings };
}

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
