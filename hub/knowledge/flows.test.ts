import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { sha256Hex } from '../records/api.ts';
import type { TemporaryPostgres } from '../testing/postgres.ts';
import { KnowledgeFlowError } from './flows.ts';
import { makeWorld, startPostgres } from './test-support.ts';

let postgres: TemporaryPostgres;

before(async () => {
  postgres = await startPostgres();
});

after(async () => {
  await postgres?.stop();
});

async function uploadText(world: Awaited<ReturnType<typeof makeWorld>>, who: typeof world.user, text: string) {
  const bytes = Buffer.from(text, 'utf8');
  return world.kit.artifacts.ingest({
    bytes,
    mediaType: 'text/plain',
    origin: { upload: { session: 'test-session', message: 'msg-1' } },
    author: { user: who.id },
    provenanceType: 'declared',
    visibility: { readers: [who.id], admins: false, packs: [], shareable: false },
  });
}

test('knowledge-flow@1 enforces maintainer ownership, personal vs public ACLs, zero-LLM RAG cosine retrieval, and 15-2 fallback decisions', async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  const flows = w.knowledge.flows!;
  assert.ok(flows);

  const manualText = '配置命令 configure bgp peer 可设置 BGP 邻居地址。\n\n默认心跳保持时间为 60 秒，超时阈值 180 秒。';
  const art = await uploadText(w, w.user, manualText);
  const artRef = `src:${art.body.sha256}`;

  // 1. User creates a personal RAG flow (dimension 4 for deterministic unit vector math; wait schema allows dimensions 1..8192 for vectors and 64..8192? Check contract!)
  const vectorDim = 4;
  const flowDef = {
    schema: 'knowledge-flow@1' as const,
    id: 'user-rag-kb',
    title: '个人 BGP 笔记库',
    maintainer: w.user.id,
    visibility: 'personal' as const,
    format: 'markdown' as const,
    index_mode: 'vector_chunks' as const,
    source: {
      kind: 'rag' as const,
      source_refs: [artRef],
      splitter: { strategy: 'markdown_heading' as const, chunk_size: 512, chunk_overlap: 64 },
      embedding_model: 'client-text-embed-v1',
      dimensions: vectorDim,
    },
  };
  const created = await flows.register(w.user, flowDef);
  assert.equal(created.flow.id, 'user-rag-kb');

  // Strict personal isolation: neither another member NOR admin may read, list, update, or retrieve.
  assert.equal(await flows.get(w.outsider, 'user-rag-kb'), null);
  assert.equal(await flows.get(w.admin, 'user-rag-kb'), null);
  assert.deepEqual(await flows.list(w.outsider), []);
  assert.deepEqual(await flows.list(w.admin), []);
  await assert.rejects(
    () => flows.register(w.outsider, { ...flowDef, maintainer: w.outsider.id }),
    (err: unknown) => err instanceof KnowledgeFlowError && err.category === 'permission_denied',
  );
  await assert.rejects(
    () => flows.retrieve(w.admin, { flow_id: 'user-rag-kb', query_vector: [1, 0, 0, 0] }),
    (err: unknown) => err instanceof KnowledgeFlowError && err.category === 'permission_denied',
  );

  // 2. Client computes chunk slices and vectors -> Hub verifies SHA-256 slices & dimension consistency without calling any model.
  const fullBytes = Buffer.from(manualText, 'utf8');
  const splitIdx = fullBytes.indexOf('\n\n');
  const chunk1Bytes = fullBytes.subarray(0, splitIdx);
  const chunk2Bytes = fullBytes.subarray(splitIdx + 2);

  // Reject dimension mismatch clearly
  await assert.rejects(
    () =>
      flows.ingestVectors(w.user, {
        schema: 'rag-ingest-batch@1',
        flow_id: 'user-rag-kb',
        embedding_model: 'client-text-embed-v1',
        dimensions: 3,
        chunks: [{ source_ref: artRef, utf8_start: 0, utf8_end: chunk1Bytes.byteLength, text_sha256: sha256Hex(chunk1Bytes), vector: [1, 0, 0] }],
      }),
    (err: unknown) => err instanceof KnowledgeFlowError && err.category === 'invalid_parameters',
  );

  // Reject tampered text hash
  await assert.rejects(
    () =>
      flows.ingestVectors(w.user, {
        schema: 'rag-ingest-batch@1',
        flow_id: 'user-rag-kb',
        embedding_model: 'client-text-embed-v1',
        dimensions: 4,
        chunks: [{ source_ref: artRef, utf8_start: 0, utf8_end: chunk1Bytes.byteLength, text_sha256: '0'.repeat(64), vector: [1, 0, 0, 0] }],
      }),
    (err: unknown) => err instanceof KnowledgeFlowError && err.category === 'invalid_parameters',
  );

  const ingested = await flows.ingestVectors(w.user, {
    schema: 'rag-ingest-batch@1',
    flow_id: 'user-rag-kb',
    embedding_model: 'client-text-embed-v1',
    dimensions: 4,
    chunks: [
      {
        source_ref: artRef,
        section_path: 'bgp/peer',
        utf8_start: 0,
        utf8_end: chunk1Bytes.byteLength,
        text_sha256: sha256Hex(chunk1Bytes),
        vector: [1, 0, 0, 0],
      },
      {
        source_ref: artRef,
        section_path: 'bgp/timers',
        utf8_start: splitIdx + 2,
        utf8_end: fullBytes.byteLength,
        text_sha256: sha256Hex(chunk2Bytes),
        vector: [0, 1, 0, 0],
      },
    ],
  });
  assert.equal(ingested.chunks, 2);

  const hitBgp = await flows.retrieve(w.user, { flow_id: 'user-rag-kb', query_vector: [0.95, 0.05, 0, 0], top_k: 1 });
  assert.equal(hitBgp.evidence_status, 'found');
  assert.equal(hitBgp.hits.length, 1);
  assert.match(hitBgp.hits[0]!.text, /configure bgp peer/);
  assert.ok(hitBgp.hits[0]!.provenance_ref.startsWith(`${artRef}#utf8=0-`));
  assert.match(hitBgp.audit_provenance_ref, /^rec:[0-9a-f]{64}$/);

  const absentHit = await flows.retrieve(w.user, { flow_id: 'user-rag-kb', query_vector: [0, 0, 1, 0], top_k: 3 });
  assert.equal(absentHit.evidence_status, 'not_in_manual');
  assert.deepEqual(absentHit.hits, []);

  // 3. A base is personal until an administrator sets it general: the maintainer's own request for public opens nothing, and
  // only an administrator decides. Once decided, the outsider reads and retrieves without any change of ownership.
  await flows.register(w.user, { ...flowDef, visibility: 'public' });
  assert.equal(await flows.get(w.outsider, 'user-rag-kb'), null, 'a request for general opens nothing');
  assert.deepEqual(await flows.list(w.outsider), []);
  for (const member of [w.user, w.outsider]) {
    await assert.rejects(() => flows.setVisibility(member, 'user-rag-kb', 'public'), (err: unknown) => err instanceof KnowledgeFlowError && err.category === 'permission_denied');
  }
  const decided = await flows.setVisibility(w.admin, 'user-rag-kb', 'public', '合成：大家都要用');
  assert.deepEqual([decided.visibility, decided.before], ['public', 'personal']);
  assert.ok(await flows.get(w.outsider, 'user-rag-kb'));
  const outsiderHit = await flows.retrieve(w.outsider, { flow_id: 'user-rag-kb', query_vector: [0, 1, 0, 0], top_k: 1 });
  assert.equal(outsiderHit.evidence_status, 'found');
  assert.match(outsiderHit.hits[0]!.text, /180 秒/);

  // 4. Plain-text & Circle-memory snapshot flows retrieve verbatim spans deterministically.
  const memArt = await uploadText(w, w.user, '项目记忆：测试环境升级前先做备份。\n\n禁止写入生产数据库。');
  const memRef = `src:${memArt.body.sha256}`;
  await flows.register(w.user, {
    schema: 'knowledge-flow@1',
    id: 'memory-flow',
    title: '会话记忆导出库',
    maintainer: w.user.id,
    visibility: 'personal',
    provenance_grade: 'declared_supplement',
    format: 'plain_text',
    index_mode: 'full_text',
    source: { kind: 'circle_memory', memory_scopes: ['project'], snapshot_ref: memRef },
  });
  const memHit = await flows.retrieve(w.user, { flow_id: 'memory-flow', query_text: '备份' });
  assert.equal(memHit.evidence_status, 'found');
  assert.match(memHit.hits[0]!.text, /备份/);

  // 5. mcp_platform & external_kb read via ExternalReaderPort, disclosing partial_search / not_in_manual.
  // A connector stores what a person read readable by that person (and by administrators): the retrieval reads it as the one who asks.
  w.external.set('doc:spec:v1', { bytes: '# 研发 Spec\n\n新增命令 show system health\n', mediaType: 'text/markdown', personal: true });
  await flows.register(w.admin, {
    schema: 'knowledge-flow@1',
    id: 'spec-stream',
    title: '研发 Spec 直读',
    maintainer: w.admin.id,
    visibility: 'public',
    format: 'markdown',
    index_mode: 'direct_on_demand',
    source: { kind: 'mcp_platform', platform: 'doc', locators: ['doc:spec:v1', 'doc:spec:missing'] },
  });
  // Even an administrator's own definition is only asking for general: he decides it as he decides for the others.
  assert.equal(await flows.get(w.user, 'spec-stream'), null);
  await flows.setVisibility(w.admin, 'spec-stream', 'public');
  const extRes = await flows.retrieve(w.user, { flow_id: 'spec-stream', query_text: 'show system health' });
  assert.equal(extRes.evidence_status, 'partial_search');
  assert.deepEqual(extRes.searched_sources, ['doc:spec:v1', 'doc:spec:missing']);
  assert.match(extRes.hits[0]!.text, /show system health/);

  // 6. 15-2 Manual fallback decision records wait_for_docs vs force_continue_with_declared_sources with declared_supplement grade.
  await assert.rejects(
    () =>
      flows.recordFallbackDecision(w.user, {
        schema: 'manual-fallback-decision@1',
        product: 'acme',
        target_build: 'Rel_ACME_9_0',
        checked_platforms: ['manual-store', 'build-site'],
        decision: 'force_continue_with_declared_sources',
      }),
    (err: unknown) => err instanceof KnowledgeFlowError && err.category === 'invalid_parameters',
  );
  const fallback = await flows.recordFallbackDecision(w.user, {
    schema: 'manual-fallback-decision@1',
    product: 'acme',
    target_build: 'Rel_ACME_9_0',
    checked_platforms: ['manual-store', 'build-site'],
    decision: 'force_continue_with_declared_sources',
    mounted_sources: [{ kind: 'local_upload', external_or_ref: artRef, provenance_grade: 'declared_supplement' }],
  });
  assert.equal(fallback.decision.mounted_sources?.[0]?.provenance_grade, 'declared_supplement');
  const latestFallback = await flows.latestFallbackDecision(w.user, 'acme', 'Rel_ACME_9_0');
  assert.equal(latestFallback?.record, fallback.record);
});
