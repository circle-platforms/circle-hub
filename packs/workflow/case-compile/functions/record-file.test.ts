import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import SLOTS from '../recompose/slots.schema.json' with { type: 'json' };
import { shapeIssues } from '../recompose/functions/record-shape.ts';
import { assertValidRecomposeShape, recordFor } from '../recompose/tools/submit-records.ts';

const page = readFileSync(new URL('../tools/record-file.md', import.meta.url), 'utf8');
const example = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(page)![1]!);

test('the example of the record file page is a file the tools take: its shape is the compact one and the record built from it has the declared shape', () => {
  const src = 'src:dcffbbfc0d99ef1e2a930c10a2eea81cbbc272aadd2c892440c528578df3f45a', atom = (id: string, kind: string, text: string, node: string, after: string[] = []) => ({ id, kind, text, content: text, reference: `${src}/kityminder@1/n/${node}`, start: 0, end: [...text].length, after });
  const item = { id: 'n/case-1', fields: { case_id: 'case-0001', source_ref: src, node: 'n/case-1', atoms: [atom('a1', 'action', 'widget health interval pool1 5', 'case-1'), atom('a2', 'expectation', 'show health 显示 pool1 的探测间隔为 5 秒', 'expected-1', ['a1'])] } };
  assert.equal(assertValidRecomposeShape(example, 'the example', true).item, item.id);
  const record = recordFor(item, example, 'model');
  assert.deepEqual(shapeIssues((SLOTS as any).item.record.data, record), []);
  assert.equal(record.preconditions.find((row: any) => row.atom_id === 'a1').parts.length, 2);
});

test('the page names every field the compact file may have, and every value a field of it is chosen from', () => {
  const format = JSON.parse(readFileSync(new URL('../tables/recompose-format.json', import.meta.url), 'utf8'));
  for (const field of ['item', 'method', 'slots', 'preconditions', 'adapted', 'parameter_bindings', 'open_issues', 'postconditions', 'execution_context', 'execution_parts']) assert.ok(page.includes(`- \`${field}\``) || page.includes(`, \`${field}\``), field);
  for (const value of [...format.method_kinds, ...format.knowledge_locations, ...format.states, ...format.actions]) assert.ok(page.includes(`\`${value}\``), value);
});
