import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellFixture, cellPlan, EXPECTED_REF, EXPECTED } from '../testing/blocks.ts';
import { coreModel } from '../testing/workbook-model.ts';
import { lowerPlanIr, specializePlanIrSchema, BASE_IR_SCHEMA } from './generated/skills/command-tools/plan-lowering/index.ts';
import { commandTemplate } from './cell-commands.ts';
import { readSlots } from './slots.ts';
import { checkContractShape } from './checks.ts';
import { generateWorkbook } from './generate.ts';
import { readWorkbook } from './workbook.ts';
import { sourceDocument } from './runtime-contract.ts';

test('a frozen plan schema takes empty cell calls and does not expose unapproved selectors', () => {
  const f = cellFixture();
  const schema = () => specializePlanIrSchema(BASE_IR_SCHEMA, f.profile, { enabled: f.contract.enabled, block_model: f.contractDoc.runtime.block_model });
  const entry = (value: Record<string, any>) => value.$defs.call.oneOf.find((v: Record<string, any>) => v.properties.method.const === 'table_cell');
  const selected = entry(schema());
  assert.deepEqual(selected.properties.args.const, []);
  assert.deepEqual(selected.properties.keywords.const, {});
  f.profile.allowed = f.profile.allowed.filter(call => call.method !== 'table_cell');
  const closed = schema() as Record<string, any>;
  assert.equal(entry(closed), undefined);
  assert.ok(!closed.properties.blocks.items.properties.kind.enum.includes('SELECT_CELL'));
  assert.equal(closed.properties.blocks.items.properties.input_register, undefined);
});

test('a filename selected at runtime stays bound in the device operation, its derived inverse and independent workbook readback', () => {
  const f = cellFixture(), p = cellPlan(), c = f.catalog;
  const type = { name: 'file', type: 'string', native_type: { name: 'synthetic-file', declaration: 'src:' + c.root + '/json@1/p/types/path', grammar: 'synthetic-tree@1' } };
  c.entries[1].signatures[0].params = [type];
  c.entries[2].signatures[0].params = [type];
  c.policy.inverse_rules = [{ source_prefix: '/commands/demo/set', inverse_prefix: '/commands/no/demo/set', leading_parameters: 1 }];
  p.blocks.pop();
  p.blocks[1].register = 'filename';
  p.blocks[2].input_register = 'filename';
  p.blocks[2].call.args = ['demo set files/{}'];
  for (const row of [p.blocks[3].assertions[0], p.block_context!.causal_links[0]]) {
    row.locator = { reference: EXPECTED_REF };
    delete row.quote;
  }
  const ir = { schema: 'plan-ir@1', item: 'doc:0', handling: 'handled', blocks: p.blocks, block_context: p.block_context, obligations: p.obligations };
  const lowered = lowerPlanIr(ir, { knowledgeRoot: c.root, profileBed: f.profile.bed, profile: f.profile, knowledgeTexts: new Map([[EXPECTED_REF, EXPECTED]]), policy: { ...c.policy, inverse_alternatives: [] } });
  assert.ok(lowered.ok);
  const data = lowered.payload.slots!.plan[0].data, parsed = readSlots(data);
  assert.ok(parsed.ok);
  assert.ok(checkContractShape(f.subject(data)).every(r => r.verdict === 'pass'));
  const input = { ...f, slots: parsed.slots, plan_run: 'run_00000000000000000000000000', build: 'SYN-BUILD-A' };
  const model = coreModel(generateWorkbook(input)), read = readWorkbook(model, input);
  assert.ok(read.ok);
  assert.deepEqual(read.executions.filter(e => e.i === 'filename').map(e => e.args[0]), ['demo set files/{}', 'no demo set files/{}']);
  const manual = lowerPlanIr({ ...ir, cleanup_mode: 'manual', manual_cleanup_blocks: [
    { step_or_block_id: 'configure', input_register: 'filename', call: { ...p.blocks[2].call, args: ['no demo set files/{}'] } },
  ] }, { knowledgeRoot: c.root, profileBed: f.profile.bed, profile: f.profile, knowledgeTexts: new Map([[EXPECTED_REF, EXPECTED]]), policy: { ...c.policy, inverse_alternatives: [] } });
  assert.ok(manual.ok, JSON.stringify(manual));
  const written = readSlots(manual.payload.slots!.plan[0].data);
  assert.ok(written.ok);
  const given = { ...input, slots: written.slots };
  const again = readWorkbook(coreModel(generateWorkbook(given)), given);
  assert.ok(again.ok);
  assert.deepEqual(again.executions.filter(e => e.i === 'filename').map(e => e.args[0]), ['demo set files/{}', 'no demo set files/{}']);
  const original = sourceDocument(input.contract)! as Record<string, any>;
  original.runtime.block_model.capture_registers = false;
  assert.equal(readWorkbook(model, input).ok, false);
});

test('template binding retains the actual declared type and refuses uncertain and ambiguous positions, and does not refuse a position declared as a credential', () => {
  const f = cellFixture();
  const def = { ...f.catalog.entries[1], path: '/commands/demo/set' };
  const template = () => commandTemplate([def], 'demo set {}', 'selected');
  const position = template()!.parameters[0];
  assert.equal(position.type.catalog_type, 'int');
  assert.equal(position.parsed.kind, 'runtime_cell');
  const c = f.catalog.policy as Record<string, unknown>;
  const before = checkContractShape(f.subject(cellPlan())).map(r => r.verdict);
  c.credentials = [{ command_prefix: def.path, parameter: 0, source: 'synthetic credential position' }];
  assert.ok(before.every(verdict => verdict !== 'fail'), 'the plan passes without the declaration');
  assert.deepEqual(checkContractShape(f.subject(cellPlan())).map(r => r.verdict), before, 'the declaration changes no verdict (the owner\'s answer of 2026-12-20, item 8)');
  const param = def.signatures[0].params[0] as Record<string, unknown>;
  param.unchecked_constraints = ['synthetic'];
  assert.equal(template(), null);
  delete param.unchecked_constraints;
  param.optional = true;
  def.signatures[0].params.push({ ...param, name: 'other' });
  assert.equal(template(), null);
});

test('an address family verified by the runner can disambiguate a complete dynamic argument only', () => {
  const f = cellFixture();
  const def = { ...f.catalog.entries[1]!, path: '/commands/demo/set' };
  const signature = def.signatures[0]!;
  const alternatives = ['ipv4','ipv6'].map((type, index) => ({...signature, id:String(index+1),
    reference:signature.reference + '-' + index, params:[{...signature.params[0]!, type}]}));
  const definitions = [{ ...def, signatures: alternatives }];
  assert.equal(commandTemplate(definitions,'demo set {}','value'),null);
  for (const family of ['ipv4','ipv6'] as const) {
    const template = commandTemplate(definitions,'demo set {}','value',family);
    assert.equal(template?.parameters[0]?.type.catalog_type,family);
    assert.equal(commandTemplate(definitions,'demo set prefix{}','value',family),null);
    assert.equal(commandTemplate([{ ...def, signatures:[...alternatives,...alternatives.map(s => ({...s, reference:s.reference+'x'}))] }],
      'demo set {}','value',family),null);
  }
});
