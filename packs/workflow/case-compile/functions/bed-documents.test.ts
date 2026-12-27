import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { documentsRead, sameDocuments } from './bed-documents.ts';

/** The two documents of an executor of this release, in the fields that a real one has. */
const documents = (n: number) => ({
  contract: {
    schema: 'runtime-contract@2', contract_sha256: String(n).repeat(64), original: { contract_sha256: String(n).repeat(64), interface_sha256: 'e'.repeat(64) }, source_hashes: { ['runner-' + n + '.py']: String(n).repeat(64) }, atlas_snapshot: { version: '1.7.' + n },
    certification: { execution: { minimum: '20261216-2' + n, runners: { ['20261216-2' + n]: String(n).repeat(64), '20261216-20': 'f'.repeat(64) }, methods: [{ method: 'send', minimum: '20261216-2' + n }] } },
    runtime: { minimum_version: 'synthetic.runtime', runner_source: 'runner-' + n + '.py', runner_sha256: String(n).repeat(64), block_model: { facts: ['The executor makes the partitions itself.'] } },
    effects: { cli: { source: `src:${String(n).repeat(64)}/json@1/p`, budget: 1 } },
  },
  profile: { schema: 'runtime-profile@1', bed: 'bed-a', job_seconds: 2400, runtime: { certification: { minimum: '20261216-2' + n } } },
});
type Documents = ReturnType<typeof documents>;

// Of the revisions of the rules of a real executor from 2026-12-18 to 25 two had other numbers alone, in about 180 and 40 places, and one had three facts more.
test('a revision of the documents of an executor that has other digests and release numbers says the same; one more fact, one more certified method, another time limit or a document that is not there says something else', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bed-documents-'));
  const write = async (dir: string, { contract, profile }: { contract: unknown; profile?: unknown }): Promise<string> => { await mkdir(join(root, dir, 'sources'), { recursive: true }); for (const [slot, value] of Object.entries({ contract, profile })) if (value !== undefined) await writeFile(join(root, dir, 'sources', slot + '.json'), JSON.stringify(value)); return join(root, dir); };
  const before = await write('before', documents(1)), changed = async (name: string, change: (now: Documents) => void): Promise<boolean> => { const now = documents(2); change(now); return sameDocuments(before, await write(name, now)); };
  assert.equal(await changed('numbers', () => undefined), true);
  assert.equal(await changed('fact', ({ contract }) => { contract.runtime.block_model.facts.push('It takes them down again.'); }), false);
  assert.equal(await changed('method', ({ contract }) => { contract.certification.execution.methods.push({ method: 'read', minimum: '20261216-22' }); }), false);
  assert.equal(await changed('effect', ({ contract }) => { contract.effects.cli.budget = 2; }), false);
  assert.equal(await changed('limit', ({ profile }) => { profile.job_seconds = 10_800; }), false);
  assert.equal(await sameDocuments(before, await write('missing', { contract: documents(2).contract })), false);
  // That is no word against them: whoever keeps the answer asks whether they could be read.
  await writeFile(join(await write('torn', documents(2)), 'sources', 'contract.json'), '{');
  assert.deepEqual(await Promise.all(['before', 'missing', 'torn'].map((dir) => documentsRead(join(root, dir)))), [true, false, false]);
});
