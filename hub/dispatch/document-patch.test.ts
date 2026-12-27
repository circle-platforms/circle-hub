import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorDefinition } from './definition.ts';
import { documentsOf } from './document-patch.ts';

test('with the rule of an environment the one of the program changes that its other executor was made from, and a document that a program at another address reads is not changed', async () => {
  const at = 'https://jump-a.invalid/mcp', entry = (id: string, target: string, contract: string, more: { program?: string; endpoint?: string } = {}) => ({
    row: { id, target, enabled: target.startsWith('bed'), resources: target.startsWith('bed') ? [target + '/device'] : [], documents: [contract, 'profile'], manifest: null, program: more.program ?? null },
    source: { endpoint: more.endpoint ?? at, target, input_documents: { contract, profile: 'profile' }, precheck_context: more.program === undefined ? {} : { bound_program: more.program } },
  });
  // Whoever registers the executor that installs is not asked for a program. Until 2026-12-28 the program kept the rule from before the installation, and the next registration of the environment brought it back.
  const installs = entry('installs', 'bed-a', 'contract-of-a'), registered = [entry('program-a', 'program-a', 'contract'), entry('runs', 'bed-a', 'contract-of-a', { program: 'program-a' }), installs, entry('installs-too', 'program-a', 'contract', { endpoint: at + '/' })];
  const documents = async () => documentsOf({ bindings: async () => registered.map((one) => one.row), readSource: async (id: string) => registered.find((one) => one.row.id === id) } as unknown as Parameters<typeof documentsOf>[0], installs.source as unknown as ExecutorDefinition, 'contract');
  assert.deepEqual(await documents(), { names: ['contract', 'contract-of-a'], shared: null });
  registered.push(entry('program-b', 'program-b', 'contract', { endpoint: 'https://jump-b.invalid/mcp' }));
  assert.deepEqual(await documents(), { names: ['contract', 'contract-of-a'], shared: 'contract' });
});
