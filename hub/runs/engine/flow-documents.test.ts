// Which uploads of a member the base he registers makes his alone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KnowledgeFlowDefinition } from '../../../contracts/src/knowledge.ts';
import type { Artifacts, Principal, SourceArtifact } from '../../records/api.ts';
import { ownUploadsNamedBy } from './flow-documents.ts';

const owner: Principal = { id: 'usr_' + 'a'.repeat(26), name: '合成成员', role: 'user' };
const other = 'usr_' + 'b'.repeat(26);
const sha = (letter: string): string => letter.repeat(64);

/** A stored capture: only what the choice looks at. */
function capture(digest: string, kind: 'upload' | 'read', author: string | null, admins: boolean): SourceArtifact {
  return { digest, body: { origin: kind === 'upload' ? { upload: { session: null, message: null } } : { read: { object: 'synthetic:doc:1', resource: null, action: null } }, author: { user: author, declared: null }, visibility: { readers: author === null ? [] : [author], admins, packs: [], shareable: false } } } as unknown as SourceArtifact;
}
const flow = (references: string[]) => KnowledgeFlowDefinition.parse({ schema: 'knowledge-flow@1', id: 'kb-docs', title: '合成知识库', maintainer: owner.id, visibility: 'personal', source: { kind: 'plain_text', source_refs: references }, format: 'plain_text', index_mode: 'full_text' });
function artifacts(records: Record<string, SourceArtifact[]>) {
  const asked: string[] = [];
  return { asked, port: { records: async (digest: string) => { asked.push(digest); return records[digest] ?? []; } } as Pick<Artifacts, 'records'> };
}

test('only his own uploads that administrators may read are named: another member\'s copy, a personal original and a read are not', async () => {
  const f = artifacts({
    [sha('a')]: [capture('r1', 'upload', owner.id, true), capture('r2', 'upload', other, true), capture('r3', 'upload', owner.id, false), capture('r4', 'read', null, true)],
  });
  assert.deepEqual(await ownUploadsNamedBy(f.port, owner, flow(['src:' + sha('a')])), ['r1']);
});

test('a reference to a part of an upload names the upload, and a repeated upload is named once', async () => {
  const f = artifacts({ [sha('a')]: [capture('r1', 'upload', owner.id, true)], [sha('b')]: [capture('r5', 'upload', owner.id, true)] });
  const named = await ownUploadsNamedBy(f.port, owner, flow(['src:' + sha('a'), 'src:' + sha('a') + '/text@1/l/1', 'src:' + sha('b')]));
  assert.deepEqual(named, ['r1', 'r5']);
  assert.deepEqual(f.asked, [sha('a'), sha('a'), sha('b')], 'each reference is looked up by its bytes');
});

test('a base that rests on no upload names nothing and looks nothing up', async () => {
  const f = artifacts({});
  const system = KnowledgeFlowDefinition.parse({ schema: 'knowledge-flow@1', id: 'kb-system', title: '合成', maintainer: owner.id, visibility: 'personal', source: { kind: 'external_kb', resource_id: 'synthetic-kb', collection: 'faq' }, format: 'json', index_mode: 'direct_on_demand' });
  assert.deepEqual(await ownUploadsNamedBy(f.port, owner, system), []);
  assert.deepEqual(f.asked, []);
});
