// The uploads a knowledge-flow definition names as the content of its base.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KnowledgeFlowDefinition } from '../../contracts/src/knowledge.ts';
import { flowSourceReferences } from './api.ts';

const a = 'src:' + 'a'.repeat(64);
const b = 'src:' + 'b'.repeat(64) + '/text@1/l/1';
const base = { schema: 'knowledge-flow@1', id: 'kb-sources', title: '合成知识库', maintainer: 'usr_' + '0'.repeat(26), visibility: 'personal' } as const;

test('the documents of a base are the originals its definition rests on, by kind of source', () => {
  const plain = KnowledgeFlowDefinition.parse({ ...base, source: { kind: 'plain_text', source_refs: [a, b] }, format: 'plain_text', index_mode: 'full_text' });
  assert.deepEqual(flowSourceReferences(plain), [a, b]);
  const rag = KnowledgeFlowDefinition.parse({ ...base, source: { kind: 'rag', source_refs: [a], splitter: { strategy: 'markdown_heading', chunk_size: 512, chunk_overlap: 64 }, embedding_model: 'synthetic-embedding-1', dimensions: 4 }, format: 'markdown', index_mode: 'vector_chunks' });
  assert.deepEqual(flowSourceReferences(rag), [a]);
  const memory = KnowledgeFlowDefinition.parse({ ...base, source: { kind: 'circle_memory', memory_scopes: ['project'], snapshot_ref: b }, format: 'plain_text', index_mode: 'full_text' });
  assert.deepEqual(flowSourceReferences(memory), [b]);
});

test('a base that reads a connected system or an external knowledge base has no uploaded document', () => {
  const system = KnowledgeFlowDefinition.parse({ ...base, source: { kind: 'mcp_platform', platform: 'doc_server', locators: ['manual:file:spec/proxy-limits.md'] }, format: 'markdown', index_mode: 'direct_on_demand' });
  assert.deepEqual(flowSourceReferences(system), []);
  const external = KnowledgeFlowDefinition.parse({ ...base, source: { kind: 'external_kb', resource_id: 'synthetic-kb', collection: 'faq' }, format: 'json', index_mode: 'direct_on_demand' });
  assert.deepEqual(flowSourceReferences(external), []);
});

test('the list is a copy: changing it does not change the definition', () => {
  const plain = KnowledgeFlowDefinition.parse({ ...base, source: { kind: 'plain_text', source_refs: [a] }, format: 'plain_text', index_mode: 'full_text' });
  flowSourceReferences(plain).push(b);
  assert.deepEqual(flowSourceReferences(plain), [a]);
});
