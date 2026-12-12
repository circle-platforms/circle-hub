import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entry, profileDocument } from '../testing/runtime.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { bedsOf, CONTRACT_DOC, contractOf } from './test-support.ts';
import { parseProfile } from './profile.ts';
import { managedSession } from './managed-sessions.ts';

const required = { segment: 'area-a', identity: 'observer' };
const session = { ...required, id: 'seat-a', object: 'widget-seat', method: 'managed' };
const other = { ...session, id: 'seat-b', segment: 'area-b' };

function documents() {
  const doc = structuredClone(CONTRACT_DOC);
  const source = 'src:' + 'd'.repeat(64) + '/json@1/p';
  doc.types.context = { declaration: { name: 'context', catalog_type: 'enum', declaration: source + '/types/context', grammar: 'runtime-contract@2' }, values: [session.id, other.id] };
  doc.roles.execution_context = { source: source + '/roles/execution_context' };
  doc.effects.effect_0.roles.push('execution_context');
  doc.entries.push({
    ...entry(session.object, session.method, [
      { name: 'line', kind: 'positional_only', required: true, default: null },
      { name: 'context', kind: 'keyword_only', required: true, default: null },
    ]),
    typed_authority: { source: source + '/methods/managed', parameters: { line: { type: 'text', role: 'device_cli' }, context: { type: 'context', role: 'execution_context' } }, effects: ['effect_0'] },
  });
  const contractDoc = signTypedRuntime(doc);
  const base = profileDocument(contractDoc);
  const method = { object: session.object, method: session.method, parameters: { line: 'device_cli', context: 'execution_context' } };
  const profileDoc = { ...base, allowed: [...base.allowed, method], execution_contexts: [session, other] };
  return { contractDoc, profileDoc };
}

test('the seat exposes only registered contexts from its enabled method and declared enum', () => {
  const { contractDoc, profileDoc } = documents();
  const parse = (execution_contexts: unknown) => parseProfile({ ...profileDoc, execution_contexts }, contractOf(contractDoc), bedsOf());
  const result = parse(profileDoc.execution_contexts);
  assert.ok(result.ok, JSON.stringify(result));
  assert.deepEqual(managedSession(result.profile, session.object, session.method, session.id), session);
  assert.equal(managedSession(result.profile, session.object, 'configure', session.id), undefined);
  assert.equal(managedSession(result.profile, 'widget-host', session.method, session.id), undefined);
  for (const invalid of [null, [session, session], [{ ...session, id: 'other' }], [{ ...session, method: 'configure' }],
    [{ ...session, extra: 'unlisted' }], [session, { ...session, id: other.id }], [session, { ...other, id: session.id }]]) {
    assert.equal(parse(invalid).ok, false);
  }
  const preparation = [{ object: session.object, method: session.method, args: ['widget health interval 60'], keywords: { context: session.id } }];
  assert.equal(parseProfile({ ...profileDoc, preparation }, contractOf(contractDoc), bedsOf()).ok, false);
});
