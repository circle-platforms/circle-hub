import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { planIrOutline, schemaOutline, slotsOutline } from './schema-outline.ts';

test('fields are listed with type, required mark, values and the schema\'s own description; alternatives are named by what tells them apart', () => {
  const schema = {
    type: 'object', additionalProperties: false, required: ['kind', 'steps'],
    properties: {
      kind: { enum: ['flat', 'block'] },
      note: { type: 'string', minLength: 1, maxLength: 80, description: '一行说明' },
      wait: { type: 'integer', minimum: 1, maximum: 600 },
      steps: { type: 'array', minItems: 1, maxItems: 9, items: { anyOf: [
        { type: 'object', additionalProperties: false, required: ['kind', 'call'], properties: { kind: { const: 'SEND' }, call: { type: 'object', required: ['args'], properties: { args: { type: 'array', items: { type: 'string' } }, keywords: { type: 'object', additionalProperties: { anyOf: [{ type: 'string' }, { type: 'integer', minimum: 0 }] } } } } } },
        { type: 'object', additionalProperties: false, required: ['kind', 'from'], properties: { kind: { const: 'PICK' }, from: { type: 'string', pattern: '^[a-z]+$' } } },
      ] } },
    },
  };
  assert.deepEqual(schemaOutline(schema, 'plan.data'), [
    'kind*: "flat" | "block"',
    'note: string (non-empty, at most 80 characters) — 一行说明',
    'wait: integer (1..600)',
    'steps*: list (at least 1 item, at most 9 items), each item:',
    '  one of',
    '    · kind="SEND": object:',
    '      kind*: fixed as "SEND"',
    '      call*: object; other keys allowed:',
    '        args*: list, each item string',
    '        keywords: object; other keys\' values: string | integer (0..)',
    '    · kind="PICK": object:',
    '      kind*: fixed as "PICK"',
    '      from*: string (matches /^[a-z]+$/)',
  ]);
});

test('a structure written out before is named where it comes again, not repeated', () => {
  const quote = { type: 'object', additionalProperties: false, required: ['reference', 'text'], properties: { reference: { type: 'string', minLength: 1, description: '引用的来源，形如 tree:<根>/<路径>@<条目>；由 Hub 逐字核对' }, text: { type: 'string', minLength: 1, description: '引用的原文，逐字' } } };
  const lines = schemaOutline({ type: 'object', properties: { first: { type: 'object', properties: { quote } }, second: { type: 'object', properties: { quote } } } }, 'data');
  assert.deepEqual(lines.filter((line) => line.includes('quote')), ['    quote: object:', '    quote: same as data.first.quote']);
  assert.equal(lines.filter((line) => line.includes('引用的原文')).length, 1);
});

test('the outline the pack ships is the outline of the schema it ships, and is a fraction of its size', () => {
  const schema = readFileSync(new URL('../slots.schema.json', import.meta.url), 'utf8');
  const shipped = readFileSync(new URL('../tools/plan-fields.md', import.meta.url), 'utf8');
  assert.equal(shipped, slotsOutline(JSON.parse(schema)), 'regenerate tools/plan-fields.md from slots.schema.json (functions/schema-outline.ts slotsOutline)');
  assert.ok(shipped.length * 4 < schema.length, `${shipped.length} characters of outline for ${schema.length} of schema`);
  const names = new Set<string>(), descriptions = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (node === null || typeof node !== 'object') return;
    const row = node as Record<string, unknown>;
    if (row.properties && typeof row.properties === 'object') for (const name of Object.keys(row.properties as object)) names.add(name);
    if (typeof row.description === 'string') descriptions.add(row.description.trim().replace(/\s+/g, ' '));
    Object.values(row).forEach(visit);
  };
  visit(JSON.parse(schema));
  for (const name of names) assert.ok(new RegExp(`(^|\\n)\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\*?: `).test(shipped), `field ${name}`);
  for (const description of descriptions) assert.ok(shipped.includes(description), `description: ${description.slice(0, 40)}`);
});

test('the plan-ir field list names a titled definition at its uses and writes it once, lists the fields of freely named entries, and refuses a note without a field and a top-level field without a note', () => {
  const schema = {
    type: 'object', additionalProperties: false, required: ['kind'],
    properties: {
      kind: { const: 'demo@1' },
      names: { type: 'object', additionalProperties: { type: 'object', additionalProperties: false, required: ['role'], properties: { role: { enum: ['near', 'far'] } } } },
      rows: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['where'], properties: { where: { $ref: '#/$defs/place' }, call: { $ref: '#/$defs/call' } } } },
    },
    $defs: {
      place: { anyOf: [{ type: 'object', additionalProperties: false, required: ['line'], properties: { line: { type: 'integer', minimum: 1 } } }, { type: 'object', additionalProperties: false, required: ['mark'], properties: { mark: { type: 'string', minLength: 1 } } }] },
      call: { type: 'object', required: ['verb'], properties: { verb: { type: 'string', minLength: 1 } } },
    },
  };
  const notes = { kind: '格式名', names: '起名字', 'names.*.role': '远近', rows: '各行', 'rows[].where': '这一行的位置', '$defs.place': '位置的两种写法', '$defs.place.line': '第几行' };
  const text = planIrOutline(schema, { titles: { place: '位置' }, notes });
  const lines = text.split('\n');
  assert.ok(lines.includes('kind*: fixed as "demo@1" — 格式名'));
  assert.deepEqual(lines.slice(lines.indexOf('names: object — 起名字:'), lines.indexOf('names: object — 起名字:') + 3), ['names: object — 起名字:', '  <name>: object:', '    role*: "near" | "far" — 远近']);
  assert.ok(lines.includes('  where*: 位置 (written at the end) — 这一行的位置'), text);
  assert.ok(lines.includes('    verb*: string (non-empty)'), 'a definition without a title is set in where it is used');
  assert.deepEqual(lines.slice(lines.indexOf('## 位置')), ['## 位置', 'one of — 位置的两种写法', '  · shape 1: object:', '    line*: integer (1..) — 第几行', '  · shape 2: object:', '    mark*: string (non-empty)', '']);
  assert.throws(() => planIrOutline(schema, { notes: { ...notes, 'rows[].absent': '没有这个字段' } }), /rows\[\]\.absent does not match/);
  const { rows: _rows, 'rows[].where': _where, ...withoutRows } = notes;
  assert.throws(() => planIrOutline(schema, { notes: withoutRows }), /top-level field rows has no note/);
  assert.throws(() => planIrOutline(schema, { titles: { absent: '没有' }, notes }), /definition that is not there: absent/);
});

test('the plan-ir field list the pack ships is the one of the schema and the notes it ships', () => {
  const schema = JSON.parse(readFileSync(new URL('./generated/skills/command-tools/plan-lowering/plan-ir.schema.json', import.meta.url), 'utf8'));
  const table = JSON.parse(readFileSync(new URL('../tables/plan-ir-notes.json', import.meta.url), 'utf8'));
  assert.equal(readFileSync(new URL('../tools/plan-ir.md', import.meta.url), 'utf8'), planIrOutline(schema, table), 'run node packs/workflow/case-compile/pack-files.ts --write');
});
