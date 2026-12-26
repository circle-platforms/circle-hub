import assert from 'node:assert/strict';
import { entry, profileDocument } from './runtime.ts';
import { signTypedRuntime } from './typed-fixtures.ts';
import { generationFixture } from './workbook.ts';
import { bedsOf, CONTRACT_DOC, contractOf, goodData, subjectOf } from '../functions/test-support.ts';
import { parseProfile } from '../functions/profile.ts';
import type { GenerationInput } from '../functions/generate.ts';

export const required = { segment: 'area-a', identity: 'observer' };
export const session = { ...required, id: 'seat-a', object: 'widget-seat', method: 'managed' };
export const other = { ...session, id: 'seat-b', segment: 'area-b' };
/** The global context, with an account of its own. */
export const everywhere = { ...session, id: 'seat-all', segment: null, identity: 'operator' };

export function documents(keyword = 'context', contexts: ReadonlyArray<Omit<typeof session, 'segment'> & { segment: string | null }> = [session, other]) {
  const doc = structuredClone(CONTRACT_DOC);
  const source = 'src:' + 'd'.repeat(64) + '/json@1/p';
  doc.types.context = { declaration: { name: 'context', catalog_type: 'enum', declaration: source + '/types/context', grammar: 'runtime-contract@2' }, values: contexts.map(({ id }) => id) };
  doc.roles.execution_context = { source: source + '/roles/execution_context' };
  doc.effects.effect_0.roles.push('execution_context');
  doc.entries.push({
    ...entry(session.object, session.method, [
      { name: 'line', kind: 'positional_only', required: true, default: null },
      { name: keyword, kind: 'keyword_only', required: true, default: null },
    ]),
    typed_authority: { source: source + '/methods/managed', parameters: { line: { type: 'text', role: 'device_cli' }, [keyword]: { type: 'context', role: 'execution_context' } }, effects: ['effect_0'] },
  });
  const contractDoc = signTypedRuntime(doc);
  const base = profileDocument(contractDoc);
  const method = { object: session.object, method: session.method, parameters: { line: 'device_cli', [keyword]: 'execution_context' } };
  const profileDoc = { ...base, allowed: [...base.allowed, method], execution_contexts: [...contexts] };
  return { contractDoc, profileDoc };
}

export function fixture(contexts?: Parameters<typeof documents>[1]) {
  const docs = documents(undefined, contexts), contract = contractOf(docs.contractDoc);
  const profile = parseProfile(docs.profileDoc, contract, bedsOf());
  assert.ok(profile.ok, JSON.stringify(profile));
  const slots = goodData();
  slots.steps[0].method = session.method;
  slots.steps[0].keywords.context = session.id;
  const input = subjectOf(slots, docs);
  input.subject.execution_context = required;
  const base = generationFixture();
  const recipe: GenerationInput = { ...base, contract, profile: profile.profile, slots, fields: { ...base.fields, execution_context: required } };
  return { recipe, input, docs };
}
