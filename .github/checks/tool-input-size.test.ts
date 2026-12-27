import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CODEX_MAX_BYTES, asCodexSends, toolInputSizeProblems } from './tool-input-size.ts';
import { TOOLS_PATH, parseToolsJson } from './tool-input-stability.ts';

test('Codex keeps the descriptions of every tool but those named with their reason', () => {
  const tools = parseToolsJson(JSON.parse(readFileSync(new URL(`../../${TOOLS_PATH}`, import.meta.url), 'utf8')));
  assert.ok(typeof tools !== 'string', String(tools));
  assert.deepEqual(toolInputSizeProblems(tools), []);
});

test('a schema is cleaned as Codex cleans it: patterns, limits and unused definitions do not count, and a missing type is filled in', () => {
  const schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', additionalProperties: false, required: ['id'],
    properties: {
      id: { type: 'string', pattern: '^x$', maxLength: 5, contentEncoding: 'base64', description: 'An id' },
      kind: { const: 'k' }, list: { type: 'array', maxItems: 3 }, open: { type: 'object', additionalProperties: {}, propertyNames: { type: 'string' } },
      choice: { anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }], description: 'A choice' }, any: { description: 'Anything' }, node: { $ref: '#/$defs/node' },
      if: { allOf: [{ if: { required: ['a'] }, then: { not: {} } }], type: 'object' },
    },
    $defs: { node: { type: 'array', items: { $ref: '#/$defs/leaf' } }, leaf: { type: 'number', minimum: 1 }, unused: { type: 'string' } },
  };
  assert.deepEqual(asCodexSends(schema), {
    type: 'object', additionalProperties: false, required: ['id'],
    properties: {
      id: { type: 'string', description: 'An id' }, kind: { type: 'string', enum: ['k'] }, list: { type: 'array', items: { type: 'string' } }, open: { type: 'object', properties: {}, additionalProperties: {} },
      choice: { anyOf: [{ type: 'string' }, { type: 'null' }], description: 'A choice' }, any: {}, node: { $ref: '#/$defs/node' }, if: { type: 'object', properties: {}, allOf: [{}] },
    },
    $defs: { node: { type: 'array', items: { $ref: '#/$defs/leaf' } }, leaf: { type: 'number' } },
  });
});

test('one byte over the limit is a finding, and so is a tool that is named without need', () => {
  const tool = (name: string, description: string) => ({ name, inputSchema: { type: 'object', properties: {}, description } });
  const room = CODEX_MAX_BYTES - Buffer.byteLength(JSON.stringify(asCodexSends(tool('demo', '').inputSchema)));
  assert.deepEqual(toolInputSizeProblems([tool('demo', 'x'.repeat(room))]), []);
  assert.equal(toolInputSizeProblems([tool('demo', 'x'.repeat(room + 1))]).length, 1);
  assert.equal(toolInputSizeProblems([tool('submit_result', 'short')]).length, 1);
  assert.equal(toolInputSizeProblems([{ name: 'submit_result', inputSchema: { type: 'object', properties: { x: { type: 'string', enum: ['y'.repeat(CODEX_MAX_BYTES)] } } } }]).length, 1);
});
