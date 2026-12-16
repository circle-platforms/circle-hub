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

  // Guarded manual mode succeeds only when rule cannot derive inverse, emitting review_flags status='未确认'.
  const manual = lowerPlanIr({ schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't', cleanup_mode: 'manual', steps: [{ id: 'custom1', object: 'seat0', method: 'command', args: ['widget custom-thing'], keywords: {} }], expects: [{ after: 1, locator: { atom_id: 'a4' } }], manual_cleanup_blocks: [{ step_or_block_id: 'custom1', call: { object: 'seat0', method: 'command', args: ['clear custom-thing'], keywords: {} }, reason: '无规则覆盖', rationale: '手工清除' }] }, ctx());
  assert.equal(manual.ok, true);
  if (manual.ok) assert.deepEqual(manual.review_flags, [{ block_id: 'custom1', code: 'manual_inverse_unverified', status: '未确认', reason: '无规则覆盖' }]);
  const cSvc = ctx();
  cSvc.bed!.services.unshift({ host: 'client0', ip: '192.0.2.80', proto: 'tcp', port: 9000 });
  const srvPick = lowerPlanIr({ schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 't', address_bindings: { s: { role: 'backend_server', family: 'ipv4' } }, steps: [{ object: 'host0', method: 'shell', args: ['echo ${addr:s}'], keywords: {} }], expects: [{ after: 1, locator: { atom_id: 'a4' } }] }, cSvc);
  assert.equal(srvPick.ok && (srvPick.payload.slots!.plan[0].data as any).steps[0].args[0], 'echo 192.0.2.90');
  assert.equal(deriveInverseCommand('show widget health', ctx().policy), null);
});

// A spelling shared by two occurrences must not couple the payload to the selected host.
const fileBinding = { role: 'backend_server', device: 'server0', family: 'ipv4', service: { proto: 'tcp', port: 80 } };
function bindService(c: PlanLoweringContext, spec: unknown, bindings = {}) {
  return lowerPlanIr({
    schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 'fetch a sample',
    address_bindings: { ...bindings, target: spec },
    steps: [{ object: 'host0', method: 'shell', args: ['fetch http://${addr:target}/sample?text=198.51.100.8'], keywords: {} }],
    expects: [],
  }, c);
}

test('a declared endpoint follows the service while a device-only binding keeps its existing order', () => {
  const c = ctx();
  const server = c.bed!.devices[2]!;
  server.ipv4.push({ ...server.ipv4[0]!, address: '192.0.2.91', value: 0xc000025bn });
  const { service, ...device } = fileBinding;
  for (const other of [{proto: 'udp', port: 80}, {proto: 'tcp', port: 8080}]) {
    for (const ip of ['192.0.2.90','192.0.2.91']) {
      const alternate = ip === '192.0.2.90' ? '192.0.2.91' : '192.0.2.90';
      const record = { host: device.device, ip, ...service };
      c.bed!.services = [record, {host: device.device, ip: alternate, ...other}, { ...record }];
      for (const binding of [fileBinding, device]) {
        const result = bindService(c, binding);
        assert.ok(result.ok);
        const steps = result.payload.slots!.plan[0]!.data.steps as {args: string[]}[];
        assert.equal(steps[0]!.args[0], 'fetch http://' + (binding === device ? '192.0.2.90' : ip) + '/sample?text=198.51.100.8');
      }
      server.ipv4.reverse();
    }
  }
});

test('a unique registered endpoint is required only for a service binding', () => {
  const c = ctx();
  const server = c.bed!.devices[2]!;
  server.ipv4.push({ ...server.ipv4[0]!, address: '192.0.2.11', value: 0xc000020bn, subnet: '192.0.2.0/26' });
  const [original] = c.bed!.services;
  const second = { ...original!, ip: '192.0.2.11' };
  for (const services of [[], [original!, second], [{...original!, proto:'udp'}], [{...original!, port: 81}]]) {
    c.bed!.services = services;
    const result = bindService(c, fileBinding);
    assert.ok(!result.ok);
    assert.equal(result.problems[0]!.code, 'address_binding_unresolved');
    assert.deepEqual(result.problems.map(p => p.pointer), ['/address_bindings/target/service']);
  }
  const binding = { ...fileBinding, same_subnet_as: 'client' };
  const client = { client: {role: 'client_host', device: 'client0', family: 'ipv4'} };
  c.bed!.services = [second];
  assert.equal(bindService(c, binding, client).ok, false);
  c.bed!.services.push(original!);
  const joined = bindService(c, binding, client);
  assert.ok(joined.ok);
  const steps = joined.payload.slots!.plan[0]!.data.steps as {args: string[]}[];
  assert.equal(steps[0]!.args[0], 'fetch http://192.0.2.90/sample?text=198.51.100.8');
  for (const spec of [
    {...fileBinding, role:'client_host'}, {...fileBinding, service:null}, {...fileBinding, device:undefined},
    {...fileBinding, exclude_seats:['server0']}, {...fileBinding, family:'ipv6'},
    {...fileBinding, service:{...fileBinding.service, port:70000}}, {...fileBinding, service:{...fileBinding.service, extra:true}},
  ]) assert.equal(bindService(c, spec).ok, false);
});

test('an unresolved service does not hide a separate undeclared argument', () => {
  const result = lowerPlanIr({
    schema: 'plan-ir@1', item: 'sample', handling: 'handled', text: 'read sample',
    address_bindings: { file: { ...fileBinding, service: { proto: 'tcp', port: 443 } } },
    steps: [{ object: 'host0', method: 'shell', args: ['${addr:file}', '${addr:missing}'], keywords: {} }],
    expects: [],
  }, ctx());
  assert.ok(!result.ok);
  assert.deepEqual(result.problems.map(p => p.pointer), ['/address_bindings/file/service', '/steps/0/args/1']);
});

test('invalid service declarations are localized without echoing unrelated data', () => {
  for (const [change, field] of [
    [{ family: 'other' }, 'family'],
    [{ service: { ...fileBinding.service, other: 'unrelated-value' } }, 'service'],
    [{ service: { ...fileBinding.service, proto: 'other' } }, 'service/proto'],
    [{ service: { ...fileBinding.service, port: 65536 } }, 'service/port'],
  ] as const) {
    const result = bindService(ctx(), { ...fileBinding, ...change });
    assert.ok(!result.ok);
    assert.deepEqual(result.problems.map(p => p.pointer), ['/address_bindings/target/' + field]);
    assert.ok(!JSON.stringify(result).includes('unrelated-value'));
  }
});

test('renaming two bindings cannot decide which conflicting replacement survives', () => {
  const c = ctx();
  const source = '198.51.100.9';
  const target = { ...fileBinding, author_case_literal: source };
  const other = { role: 'client_host', device: 'client0', family: 'ipv4', author_case_literal: source };
  const lower = (a: string, b: string, second: unknown) => lowerPlanIr({
    schema: 'plan-ir@1', item: 'i', handling: 'handled', text: 'address uses',
    address_bindings: { [a]: target, [b]: second },
    steps: [{ object: 'host0', method: 'shell', args: ['${addr:' + a + '}', '${addr:' + b + '}', source], keywords: {} }],
    expects: [],
  }, c);
  for (const [left, right] of [['a', 'z'], ['z', 'a']] as const) {
    const split = lower(left, right, other);
    assert.ok(!split.ok);
    assert.deepEqual(split.problems.map(p => p.pointer), ['/address_bindings/z/author_case_literal']);
    const same = lower(left, right, target);
    assert.ok(same.ok);
    const data = same.payload.slots!.plan[0]!.data;
    assert.deepEqual(data.replacements, [{ case: source, bed: '192.0.2.90' }]);
    assert.deepEqual((data.steps as {args: string[]}[])[0]!.args, ['192.0.2.90', '192.0.2.90', source]);
    const distinct = lower(left, right, { ...other, author_case_literal: '198.51.100.10' });
    assert.ok(distinct.ok);
    assert.equal((distinct.payload.slots!.plan[0]!.data.replacements as unknown[]).length, 2);
  }
});
