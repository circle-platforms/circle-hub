import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sha256Hex } from '../records/api.ts';
import { compareDocumentIdentity } from './document-identity.ts';
import { ExecutorDefinition } from './definition.ts';
import { definition } from './testing/definition.ts';

const rule = { slot: 'rules', expected: '/original/interface', observed: '/runtime/pin' };
const identity = 'a'.repeat(64);
const revision = (bytes: Uint8Array) => 'doc:doc:demo-rules@' + sha256Hex(bytes);
const match = { runtime: { pin: identity } };

test('an executor chooses a declared read and a named document, never the artifact it checks', () => {
  const base = definition('http://127.0.0.1:1/mcp');
  const check = (identity: typeof rule & { read_index?: number }) => ExecutorDefinition.safeParse({
    ...base, input_documents: { rules: 'demo-rules' }, precheck_context: { document_identity: identity },
  }).success;
  assert.equal(check(rule), true);
  assert.equal(check({ ...rule, read_index: 0 }), true);
  assert.equal(check({ ...rule, read_index: 1 }), false);
  assert.equal(check({ ...rule, slot: 'undeclared' }), false);
  assert.equal(check({ ...rule, observed: 'not-a-pointer' }), false);
  assert.equal(ExecutorDefinition.safeParse({
    ...base, input_documents: { rules: 'demo-rules' }, proof: { ...base.proof, slot: 'rules' }, precheck_context: { document_identity: rule },
  }).success, false);
});

test('a pinned document and an independent reading supply their own identity fields', () => {
  for (const build of ['b', 'c']) {
    const bytes = Buffer.from(JSON.stringify({ original: { interface: identity, build: build.repeat(64) } }));
    assert.equal(compareDocumentIdentity(rule, revision(bytes), bytes, match), true);
    assert.equal(compareDocumentIdentity(rule, revision(bytes), bytes, { runtime: { pin: build.repeat(64) } }), false);
    assert.equal(compareDocumentIdentity(rule, revision(bytes), bytes, { runtime: { pin: sha256Hex(bytes) } }), false);
    for (const response of [null, {}, { runtime: { pin: 'missing' } }, { original: { interface: identity } }]) {
      assert.equal(compareDocumentIdentity(rule, revision(bytes), bytes, response), null);
    }
  }
});

test('unknown if the declaration or integrity of the document cannot be established', () => {
  for (const raw of ['{}', '{', '{"original":{"interface":0}}', '{"original":{"interface":"bad"}}']) {
    const bytes = Buffer.from(raw);
    assert.equal(compareDocumentIdentity(rule, revision(bytes), bytes, match), null);
  }
  const bytes = Buffer.from(JSON.stringify({ original: { interface: identity } }));
  assert.equal(compareDocumentIdentity(rule, 'doc:doc:demo-rules', bytes, match), null);
  assert.equal(compareDocumentIdentity(rule, revision(bytes), null, match), null);
  assert.equal(compareDocumentIdentity(rule, revision(bytes), Buffer.concat([bytes, Buffer.from(' ')]), match), null);
});
