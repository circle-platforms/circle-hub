import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellFixture, cellPlan } from '../testing/blocks.ts';
import { profileDocument } from '../testing/runtime.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { coreModel, digest } from '../testing/workbook-model.ts';
import { createCellRuntime, type CellRuntimeOptions } from './cell-runtime.ts';
import { generateWorkbookSet, type GenerationInput } from './generate.ts';
import { parseManifest } from './manifest.ts';
import { parseProfile } from './profile.ts';
import { parseRuntimeContract } from './runtime-contract.ts';
import { readWorkbook } from './workbook.ts';

const hash = (s: string) => digest(Buffer.from(s));
function fixture(configure?: (recipe: GenerationInput) => void, count = 1) {
  const f = cellFixture(), doc = structuredClone(f.contractDoc);
  const method = doc.entries.find((e: Record<string, unknown>) => e.f === 'table_cell');
  method.cell_effect = { device_calls: false, value_policy: { schema: 'ascii-cell-value@1', characters: 'abcABC.+-0123456789;{}', min_length: 1, max_length: 16 } };
  doc.runtime.block_model.cell_table_formats = ['delimited', 'key_value', 'blanks'];
  const signed = signTypedRuntime(doc), c = parseRuntimeContract(signed), m = parseManifest(f.inventory);
  assert.ok(c.ok && m.ok);
  f.profileDoc.workbook.template = profileDocument(signed).workbook.template;
  const p = parseProfile(f.profileDoc, c.contract, m.beds);
  assert.ok(p.ok);
  const recipes: GenerationInput[] = Array.from({ length: count }, (_, i) => ({
    fields: { ...f.fields, autoid: 'SYN-BLOCK-' + (i + 1) }, slots: cellPlan(), contract: c.contract, profile: p.profile,
    plan_run: 'run_00000000000000000000000000', build: 'SYN-BUILD-A',
  }));
  if (configure) configure(recipes[0]);
  const bytes = generateWorkbookSet(recipes), workbook = { model: coreModel(bytes), sha256: digest(bytes) };
  const read = readWorkbook(workbook.model, recipes);
  assert.ok(read.ok);
  const [source, selector, consumer] = read.executions;
  const options = (raw: string, selected: string | null): CellRuntimeOptions => ({
    recipes, workbook, autoid: recipes[0].fields.autoid,
    readOutput: row => row === source.row ? raw : row === selector.row ? selected : null,
  });
  return { options, source: source.row, selector: selector.row, consumer: consumer.row, rows: read.executions };
}

test('the runner binds the unmodified source text and exact selected value to the command of one frozen case', () => {
  const { options, source, selector, consumer, rows } = fixture(undefined, 2);
  const raw = 'node-b|ready|6\r\nnode-a|ready|7\r\n';
  const o = options(raw, '7'), bind = createCellRuntime(o);
  assert.ok(bind);
  assert.deepEqual(bind(source), { template: 'demo show', rendered: 'demo show' });
  assert.equal(bind(selector), null);
  assert.equal(bind(rows[8].row), null);
  assert.deepEqual(bind(consumer), {
    template: 'demo set {}', rendered: 'demo set 7',
    input: { register: 'selected', source_row: source, source_sha256: hash(raw), selected_sha256: hash('7'), consumed_sha256: hash('7') },
  });
  const other = createCellRuntime({ ...o, autoid: o.recipes[1].fields.autoid });
  assert.ok(other);
  assert.equal(other(rows[8].row), null);
  assert.equal(createCellRuntime({ ...o, autoid: 'absent' }), null);
  assert.equal(createCellRuntime({ ...o, workbook: { ...o.workbook, sha256: '0'.repeat(64) } }), null);
  const changed = structuredClone(o.workbook.model) as Record<string, any>;
  changed.sheets[0].rows.find((r: any) => r.number === consumer).cells.find((c: any) => c.reference.startsWith('I')).text = 'other';
  assert.equal(createCellRuntime({ ...o, workbook: { ...o.workbook, model: changed } }), null);
});

test('missing, unrelated, ambiguous, out-of-range and syntactically changed values cannot authorize a call', () => {
  const { options, consumer } = fixture();
  for (const [raw, selected] of [
    ['node-a|ready|5', null], ['node-a|ready|5', '6'], ['node-b|ready|5', '5'],
    ['node-a|ready|5\nnode-a|ready|5', '5'], ['node-a|ready|5|extra', '5'],
    ['node-a |ready|5', '5'], ['node-a|ready| 5', '5'], ['node-a|ready|0', '0'],
    ['node-a|ready|101', '101'], ['node-a|ready|abc', 'abc'], ['node-a|ready|{}', '{}'],
    ['node-a|ready|a;extra', 'a;extra'],
  ] as const) {
    const bind = createCellRuntime(options(raw, selected));
    assert.ok(bind);
    assert.equal(bind(consumer), null);
  }
  const o = options('node-a|ready|7', '7');
  const throwing = createCellRuntime({ ...o, readOutput: () => { throw new Error('private output'); } });
  assert.ok(throwing);
  assert.equal(throwing(consumer), null);
});

test('a key-value row is split once, and the header counts only rows of the declared shape', () => {
  const { options, consumer } = fixture(recipe => {
    Object.assign(recipe.slots.blocks[1], { table: { format: 'key_value', separator: ':', columns: 2, header: true }, column: 2, select: { row: 2 } });
  });
  const raw = 'banner\n\nkey:val\r\nother:ignore:me\u2028k:13\n';
  assert.equal(createCellRuntime(options(raw, '13'))?.(consumer)?.rendered, 'demo set 13');
  assert.equal(createCellRuntime(options(raw, 'ignore'))?.(consumer), null);
});

test('a row that is cut at its runs of blanks gives the command the part that the executor took', () => {
  const { options, consumer } = fixture(recipe => {
    Object.assign(recipe.slots.blocks[1], { table: { format: 'blanks', separator: '', columns: 4, header: false }, column: 3, select: { where: [{ column: 1, value: 'node-a' }] } });
  });
  const raw = 'demo show\r\n  node-b   :   6 \t 0\r\n  node-a \t :   7   0  \r\ndemo#';
  assert.equal(createCellRuntime(options(raw, '7'))?.(consumer)?.rendered, 'demo set 7');
  for (const [output, selected] of [[raw, '6'], [raw, null], [raw.replace('7', '7 7'), '7'], [raw + '\r\nnode-a : 7 0', '7']] as const) assert.equal(createCellRuntime(options(output, selected))?.(consumer), null);
});

test('selected filenames are single declared arguments, including cleanup, never substituted syntax or unrelated values', () => {
  const { options, source, selector, consumer, rows } = fixture(recipe => {
    const c = recipe.fields.command_catalog as Record<string, any>;
    const type = { name: 'file', type: 'string', native_type: { name: 'synthetic-file', declaration: 'src:' + c.root + '/json@1/p/types/path', grammar: 'synthetic-tree@1' } };
    c.entries[1].signatures[0].params = [type];
    c.entries[2].signatures[0].params = [type];
    c.policy.inverse_rules = [{ source_prefix: '/commands/demo/set', inverse_prefix: '/commands/no/demo/set', leading_parameters: 1 }];
    // The product declares the position as a credential: the owner's answer of 2026-12-20 (item 8) lets such a command be bound like any other.
    c.policy.credentials = [{ command_prefix: '/commands/demo/set', parameter: 0, source: 'synthetic' }];
    recipe.slots.blocks[2].call.args = ['demo set files/{0}'];
    Object.assign(recipe.slots.blocks[4], { input_register: 'selected', call: { ...recipe.slots.blocks[4].call, args: ['no demo set files/{0}'] } });
  });
  for (const value of ['a;b', 'a{}', 'aZ', 'a b', 'a\nb', 'a'.repeat(17)]) {
    const bind = createCellRuntime(options('node-a|ready|' + value, value));
    assert.ok(bind);
    assert.equal(bind(consumer), null);
  }
  let selected = 'Abc.+09';
  const o = options('', '');
  const bind = createCellRuntime({ ...o, readOutput: row => row === source ? 'node-a|ready|' + selected : row === selector ? selected : null });
  assert.ok(bind);
  assert.equal(bind(consumer)?.rendered, 'demo set files/Abc.+09');
  assert.equal(bind(rows.at(-1)!.row)?.rendered, 'no demo set files/Abc.+09');
  selected = 'Abc.+10';
  assert.equal(bind(consumer), null);
});
