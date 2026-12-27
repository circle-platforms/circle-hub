import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sharedValidator } from './shared-validator.ts';

const { jsonSchemaValidator: shared } = sharedValidator;
const schema = (type: string) => ({ $id: 'https://example.invalid/one', type: 'object', properties: { a: { type } }, required: ['a'] }) as never;

test('one schema is compiled once, and another one with the same name is not taken for it', () => {
  const first = shared.getValidator(schema('string'));
  assert.equal(shared.getValidator(schema('string')), first);
  const other = shared.getValidator(schema('number'));
  assert.notEqual(other, first);
  assert.equal(first({ a: 'x' }).valid, true);
  assert.equal(other({ a: 'x' }).valid, false);
  assert.match(String(other({}).errorMessage), /a/);
});
