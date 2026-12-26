// T4-1 synthetic five-case block plans. Addresses stay in 192.0.2.0/24 and 2001:db8::/32.
// Residue, missing inverse, capacity, blind segment, a second dispatch and post-run byte equality
// are already asserted by the tests named in docs/hub-r5-test-map.md. This file does not repeat them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture, positiveBlocks } from '../../packs/workflow/case-compile/testing/blocks.ts';
import { readSlots } from '../../packs/workflow/case-compile/functions/slots.ts';
import { typedAuthorityGaps } from '../../packs/workflow/case-compile/functions/typed-authority.ts';
import { checkContractShape } from '../../packs/workflow/case-compile/functions/checks.ts';
import { generateWorkbook } from '../../packs/workflow/case-compile/functions/generate.ts';
import { readWorkbook } from '../../packs/workflow/case-compile/functions/workbook.ts';
import { coreModel } from '../../packs/workflow/case-compile/testing/workbook-model.ts';

const cases = [
  { id: 'ipv4-listener', address: '192.0.2.10', kind: 'CONFIG' },
  { id: 'ipv6', address: '2001:db8:1::10', kind: 'OBSERVE_ASSERT' },
  { id: 'port-interface', address: '192.0.2.74', kind: 'CAPTURE' },
  { id: 'bond', address: '192.0.2.11', kind: 'CAPTURE_COMPARE' },
  { id: 'slb-vip', address: '192.0.2.12', kind: 'RESTORE_FROM' },
] as const;

test('five synthetic block plans compile, round-trip a workbook, and the VIP case restores from the capture', () => {
  const bed = fixture();
  const plans = positiveBlocks();
  for (const [index, item] of cases.entries()) {
    const data = plans[item.kind];
    const parsed = readSlots(data);
    assert.equal(parsed.ok, true, item.id);
    if (!parsed.ok) return;
    assert.deepEqual(typedAuthorityGaps(bed.contract, bed.profile, parsed.slots, undefined, bed.catalog, [], bed.manifest_sha256), [], item.id);
    const shape = checkContractShape(bed.subject(data, { item: item.id }));
    assert.ok(shape.every((outcome) => outcome.verdict === 'pass'), `${item.id} ${JSON.stringify(shape)}`);
    const title = `合成 ${item.id} ${item.address}`, fields = { ...bed.fields, autoid: `SYN-BLOCK-${index + 1}`, title, path: ['合成文档', '合成分组', title] };
    const recipe = { slots: parsed.slots, contract: bed.contract, profile: bed.profile, fields, plan_run: 'run_' + '0'.repeat(26), build: 'SYN_ORBIT_10_8_1' };
    const bytes = generateWorkbook(recipe);
    const read = readWorkbook(coreModel(bytes), recipe);
    assert.equal(read.ok, true, `${item.id} ${JSON.stringify(read)}`);
    assert.deepEqual(generateWorkbook(recipe), bytes);
    if (item.kind === 'RESTORE_FROM' && read.ok) assert.ok(read.executions.some((row) => row.method === 'restore_checked'));
  }
});

test('an absence stands without a declaration and is told as what an empty output passes too, and one that a declaration does not name is refused', async () => {
  const { checkExpectedSources } = await import('../../packs/workflow/case-compile/functions/checks.ts');
  const { plan, call, assertion, EXPECTED_REF } = await import('../../packs/workflow/case-compile/testing/blocks.ts');
  const bed = fixture();
  const quote = { reference: EXPECTED_REF, text: '合成原始期望' };
  const absent = { ...assertion('absent', 'observe', 'not_found'), literal: 'synthetic-record', quote };
  const data = plan([{ kind: 'OBSERVE_ASSERT', id: 'observe', call: call(), assertions: [absent] }]);
  const outcomes = (node: object) => checkExpectedSources(bed.subject(data, { expected_nodes: [node] })), check = (node: object) => outcomes(node).map(o => o.verdict);
  assert.deepEqual(outcomes(quote).map(o => [o.verdict, (o.data as { absent_only?: unknown } | undefined)?.absent_only]), [['pass', ['/data/blocks/0/assertions/0']]]);
  assert.deepEqual(check({ ...quote, declaration: { op: 'not_found', literal: absent.literal } }), ['pass']);
  assert.deepEqual(check({ ...quote, declaration: { op: 'not_found', literal: 'other' } }), ['fail']);
});
