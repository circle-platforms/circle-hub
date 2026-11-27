// Self-service knowledge flows (08-2, 08-7, 15-2):
// - Registers knowledge-flow@1 definitions across 5 source kinds (mcp_platform, rag, plain_text, circle_memory, external_kb).
// - Enforces maintainer ownership and two-level visibility (personal = maintainer-only even against admins; public = authorized members).
// - Stores pre-computed client vectors (rag-ingest-batch@1) verified against immutable CAS byte slices.
// - Performs deterministic cosine similarity & lexical retrieval in Hub with ZERO LLM or embedding model calls.
// - Records manual-fallback-decision@1 (15-2) when official docs are absent and user chooses waiting or declared supplements.
import { PROTOCOL_CODES, type ProtocolCode } from '../../contracts/generated/protocol.ts';
import {
  KNOWLEDGE_FLOW_SCHEMA,
  KnowledgeFlowDefinition,
  ManualFallbackDecision,
  RagIngestBatch,
  RagRetrieveResult,
} from '../../contracts/src/knowledge.ts';
import { sha256Hex, type Principal, type StoredRecord } from '../records/api.ts';
import type { KnowledgeContext } from './context.ts';
import { ACTION, INDEX, SCHEMAS } from './store.ts';

export type KnowledgeFlowErrorCategory =
  | 'invalid_parameters'
  | 'permission_denied'
  | 'not_found'
  | 'occupied'
  | 'temporarily_unavailable';

export class KnowledgeFlowError extends Error {
  readonly category: KnowledgeFlowErrorCategory;
  readonly code: ProtocolCode;
  readonly nextAction: string;

  constructor(category: KnowledgeFlowErrorCategory, code: ProtocolCode, message: string, nextAction: string) {
    super(message);
    this.name = 'KnowledgeFlowError';
    this.category = category;
    this.code = code;
    this.nextAction = nextAction;
  }
}

export interface FlowRecordResult {
  record: string;
  flow: KnowledgeFlowDefinition;
}

export interface RagIngestResult {
  record: string;
  flow_id: string;
  chunks: number;
}

export interface FlowRetrieveQuery {
  flow_id: string;
  query_text?: string;
  query_vector?: readonly number[];
  top_k?: number;
  min_score?: number;
}

export interface FallbackDecisionResult {
  record: string;
  decision: ManualFallbackDecision;
}

const FLOW_COMPONENT = 'knowledge.flows@1';
const UTF8_STRICT = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function parseSrcSha(uri: string): string | null {
  const m = /^src:([0-9a-f]{64})(?:$|[\/#])/.exec(uri);
  return m ? m[1]! : null;
}

function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA <= 0 || normB <= 0) return 0;
  const raw = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(0, Math.min(1, Number.isFinite(raw) ? raw : 0));
}

function lexicalScore(queryText: string, chunkText: string): number {
  const q = queryText.trim().toLowerCase();
  const t = chunkText.toLowerCase();
  if (!q || !t) return 0;
  if (t.includes(q)) return 1;
  const tokens = [...new Set(q.split(/[\s,.;:!?/\\()[\]{}"'，。；：！？、]+/).filter((w) => w.length >= 2))];
  if (tokens.length === 0) {
    // Character bigram overlap for CJK or compact identifiers without whitespace
    const chars = [...q].filter((c) => !/\s/.test(c));
    if (chars.length === 0) return 0;
    let hits = 0;
    for (let i = 0; i < chars.length; i++) {
      const gram = i + 1 < chars.length ? chars[i]! + chars[i + 1]! : chars[i]!;
      if (t.includes(gram)) hits++;
    }
    return Math.max(0, Math.min(1, hits / chars.length));
  }
  let matched = 0;
  for (const tok of tokens) if (t.includes(tok)) matched++;
  return Math.max(0, Math.min(1, matched / tokens.length));
}

interface ParagraphSpan {
  text: string;
  utf8_start: number;
  utf8_end: number;
}

function splitUtf8Paragraphs(bytes: Uint8Array): ParagraphSpan[] {
  const text = Buffer.from(bytes).toString('utf8');
  const lines = text.split(/\n/);
  const spans: ParagraphSpan[] = [];
  let byteOffset = 0;
  let acc: string[] = [];
  let blockStart = 0;
  const flush = () => {
    if (acc.length === 0) return;
    const block = acc.join('\n').trim();
    const len = Buffer.byteLength(acc.join('\n'), 'utf8');
    if (block.length > 0) {
      spans.push({ text: block.slice(0, 32768), utf8_start: blockStart, utf8_end: blockStart + len });
    }
    acc = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const lineBytes = Buffer.byteLength(line, 'utf8');
    const nlBytes = i < lines.length - 1 ? 1 : 0;
    if (line.trim() === '') {
      flush();
      byteOffset += lineBytes + nlBytes;
      blockStart = byteOffset;
      continue;
    }
    if (acc.length === 0) blockStart = byteOffset;
    acc.push(line);
    byteOffset += lineBytes + nlBytes;
  }
  flush();
  if (spans.length === 0 && bytes.byteLength > 0) {
    spans.push({ text: text.slice(0, 32768), utf8_start: 0, utf8_end: bytes.byteLength });
  }
  return spans;
}

export class KnowledgeFlows {
  readonly #context: KnowledgeContext;

  constructor(context: KnowledgeContext) {
    this.#context = context;
  }

  async #activeUser(principal: Principal): Promise<void> {
    const account = await this.#context.records.principals.get(principal.id);
    if (account === null || account.disabled || account.deleted_at) {
      throw new KnowledgeFlowError(
        'permission_denied',
        'SOURCE_NOT_PERMITTED',
        '无权限：当前账户不可用或已停用，无法访问知识流。',
        PROTOCOL_CODES.SOURCE_NOT_PERMITTED.fix,
      );
    }
  }

  async #latestDefinitionRecord(id: string): Promise<StoredRecord<KnowledgeFlowDefinition> | null> {
    const record = await this.#context.store.newest<unknown>({ key: INDEX.flow, value: id, kind: 'claim' });
    if (record === null || record.schema !== KNOWLEDGE_FLOW_SCHEMA) return null;
    const parsed = KnowledgeFlowDefinition.safeParse(record.body);
    return parsed.success ? (record as StoredRecord<KnowledgeFlowDefinition>) : null;
  }

  async #canReadFlow(caller: Principal, flow: KnowledgeFlowDefinition): Promise<boolean> {
    if (flow.visibility === 'personal') {
      // Personal flows are strictly maintainer-only, isolated from other members and admins alike.
      return flow.maintainer === caller.id;
    }
    if (flow.product_scope && caller.role !== 'admin') {
      const products = await this.#context.packs.products();
      if (products.some((p) => p.product.id === flow.product_scope)) {
        const readable = await this.#context.packs.readableProducts(caller);
        return readable.has(flow.product_scope);
      }
    }
    return true;
  }

  /** Creates or updates a knowledge-flow@1 definition after enforcing maintainer and source ACLs. */
  async register(caller: Principal, input: unknown): Promise<FlowRecordResult> {
    await this.#activeUser(caller);
    const parsed = KnowledgeFlowDefinition.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const reason = issue ? `${issue.path.join('/')} ${issue.message}` : '结构校验未通过';
      throw new KnowledgeFlowError(
        'invalid_parameters',
        'SUBMISSION_SCHEMA_VIOLATION',
        `参数无效：${KNOWLEDGE_FLOW_SCHEMA} 定义格式不合法（${reason}）；请核对来源与字段配置后重试。`,
        `检查 ${KNOWLEDGE_FLOW_SCHEMA} 定义字段并重试`,
      );
    }
    const def = parsed.data;
    if (def.maintainer !== caller.id) {
      throw new KnowledgeFlowError(
        'permission_denied',
        'SOURCE_NOT_PERMITTED',
        `无权限：创建或更新知识库 ${def.id} 时 maintainer 必须与当前账户一致（当前账户不是维护者 ${def.maintainer}）。`,
        PROTOCOL_CODES.SOURCE_NOT_PERMITTED.fix,
      );
    }

    const existing = await this.#latestDefinitionRecord(def.id);
    if (existing !== null && existing.body.maintainer !== caller.id) {
      throw new KnowledgeFlowError(
        'permission_denied',
        'SOURCE_NOT_PERMITTED',
        `无权限：当前账户不是知识库 ${def.id} 的维护者（维护者：${existing.body.maintainer}），或无权访问私人空间内容。`,
        '仅知识库维护者可更新配置，或另建新的知识库标识',
      );
    }

    const refs: string[] = [];
    if (def.source.kind === 'rag' || def.source.kind === 'plain_text') refs.push(...def.source.source_refs);
    else if (def.source.kind === 'circle_memory') refs.push(def.source.snapshot_ref);
    for (const ref of refs) {
      const sha = parseSrcSha(ref);
      const art = sha ? await this.#context.records.artifacts.source(caller, sha) : null;
      if (art === null) {
        throw new KnowledgeFlowError(
          'permission_denied',
          'SOURCE_NOT_PERMITTED',
          `无权限：当前账户无法读取引用的原件 ${ref}（可能不存在或已被限读）。`,
          '确认已上传并授权读取对应原件后再挂载知识库',
        );
      }
    }

    const stored = await this.#context.store.putClaim(KNOWLEDGE_FLOW_SCHEMA, 'declared', def, [
      { key: INDEX.flow, value: def.id },
      { key: INDEX.flowAll, value: '1' },
    ]);
    this.#context.onCacheUpdated?.([`circle-flow://${encodeURIComponent(def.id)}`]);
    return { record: stored.digest, flow: def };
  }

  /** Reads one flow definition visible to caller, or null when missing/unauthorized. */
  async get(caller: Principal, flowId: string): Promise<FlowRecordResult | null> {
    await this.#activeUser(caller);
    const rec = await this.#latestDefinitionRecord(flowId);
    if (rec === null) return null;
    if (!(await this.#canReadFlow(caller, rec.body))) return null;
    return { record: rec.digest, flow: rec.body };
  }

  /** Lists all latest flow definitions visible to caller under personal/public ACLs. */
  async list(caller: Principal, filter: { product?: string; visibility?: 'personal' | 'public' } = {}): Promise<FlowRecordResult[]> {
    await this.#activeUser(caller);
    const all = await this.#context.store.all<unknown>({ key: INDEX.flowAll, value: '1', kind: 'claim' });
    const latest = new Map<string, StoredRecord<KnowledgeFlowDefinition>>();
    for (const row of all) {
      if (row.schema !== KNOWLEDGE_FLOW_SCHEMA) continue;
      const parsed = KnowledgeFlowDefinition.safeParse(row.body);
      if (parsed.success) latest.set(parsed.data.id, row as StoredRecord<KnowledgeFlowDefinition>);
    }
    const out: FlowRecordResult[] = [];
    for (const rec of latest.values()) {
      const def = rec.body;
      if (filter.visibility !== undefined && def.visibility !== filter.visibility) continue;
      if (filter.product !== undefined && def.product_scope !== filter.product) continue;
      if (!(await this.#canReadFlow(caller, def))) continue;
      out.push({ record: rec.digest, flow: def });
    }
    return out.sort((a, b) => a.flow.id.localeCompare(b.flow.id));
  }

  /** Stores client-computed chunk vectors after verifying maintainer ownership, dimensions, and CAS UTF-8 slice digests. */
  async ingestVectors(caller: Principal, input: unknown): Promise<RagIngestResult> {
    await this.#activeUser(caller);
    const parsed = RagIngestBatch.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new KnowledgeFlowError(
        'invalid_parameters',
        'SUBMISSION_SCHEMA_VIOLATION',
        `参数无效：文件 ${typeof (input as { flow_id?: unknown })?.flow_id === 'string' ? (input as { flow_id: string }).flow_id : 'rag-ingest-batch'} 解析失败（${issue ? `${issue.path.join('/')} ${issue.message}` : '结构不合要求'}）；请检查导出是否完整或确认 Embedding 维度配置与当前知识库一致。`,
        '检查切片摘要与向量维度后重试',
      );
    }
    const batch = parsed.data;
    const flowRec = await this.#latestDefinitionRecord(batch.flow_id);
    if (flowRec === null) {
      throw new KnowledgeFlowError(
        'not_found',
        'SOURCE_ABSENT',
        `不存在：未找到目标知识库 ${batch.flow_id}；请先创建 ${KNOWLEDGE_FLOW_SCHEMA} 配置后再写入切片向量。`,
        `先配置 ${KNOWLEDGE_FLOW_SCHEMA} 再写入向量切片`,
      );
    }
    const flow = flowRec.body;
    if (flow.maintainer !== caller.id) {
      throw new KnowledgeFlowError(
        'permission_denied',
        'SOURCE_NOT_PERMITTED',
        `无权限：当前账户不是知识库 ${flow.id} 的维护者（维护者：${flow.maintainer}），或无权访问私人空间内容。`,
        PROTOCOL_CODES.SOURCE_NOT_PERMITTED.fix,
      );
    }
    if (flow.source.kind !== 'rag') {
      throw new KnowledgeFlowError(
        'invalid_parameters',
        'SUBMISSION_SCHEMA_VIOLATION',
        `参数无效：知识库 ${flow.id} 的来源类型是 ${flow.source.kind}，不支持写入 rag-ingest-batch@1 向量切片。`,
        '改为配置 kind=rag 的知识库或按对应来源读取',
      );
    }
    if (
      flow.source.embedding_model !== batch.embedding_model ||
      (flow.source.dimensions !== undefined && flow.source.dimensions !== batch.dimensions)
    ) {
      throw new KnowledgeFlowError(
        'invalid_parameters',
        'SUBMISSION_SCHEMA_VIOLATION',
        `参数无效：文件 ${batch.flow_id} 解析失败（Embedding 模型 ${batch.embedding_model}/${batch.dimensions} 与当前知识库配置 ${flow.source.embedding_model}/${flow.source.dimensions ?? '未限'} 不一致）；请检查导出是否完整或确认 Embedding 维度配置与当前知识库一致。`,
        '统一客户端侧向量模型与维度后重新写入',
      );
    }

    for (let i = 0; i < batch.chunks.length; i++) {
      const chunk = batch.chunks[i]!;
      if (chunk.vector.length !== batch.dimensions) {
        throw new KnowledgeFlowError(
          'invalid_parameters',
          'SUBMISSION_SCHEMA_VIOLATION',
          `参数无效：文件 ${batch.flow_id} 第 ${i + 1} 个切片向量长度 ${chunk.vector.length} 与声明维度 ${batch.dimensions} 不一致；请检查导出是否完整或确认 Embedding 维度配置与当前知识库一致。`,
          '重新导出该批次切片向量后写入',
        );
      }
      const sha = parseSrcSha(chunk.source_ref);
      const art = sha ? await this.#context.records.artifacts.source(caller, sha) : null;
      if (sha === null || art === null) {
        throw new KnowledgeFlowError(
          'permission_denied',
          'SOURCE_NOT_PERMITTED',
          `无权限：当前账户无权读取或找不到切片引用的原件 ${chunk.source_ref}。`,
          '确认切片 source_ref 来自当前账户上传或有权读取的原件',
        );
      }
      const bytes = await this.#context.records.objects.get(sha);
      if (bytes === null || chunk.utf8_start < 0 || chunk.utf8_end <= chunk.utf8_start || chunk.utf8_end > bytes.byteLength) {
        throw new KnowledgeFlowError(
          'invalid_parameters',
          'SUBMISSION_SCHEMA_VIOLATION',
          `参数无效：文件 ${batch.flow_id} 第 ${i + 1} 个切片字节范围 [${chunk.utf8_start}, ${chunk.utf8_end}) 超出原件边界。`,
          '按原件 UTF-8 字节边界重新切块后写入',
        );
      }
      const slice = bytes.subarray(chunk.utf8_start, chunk.utf8_end);
      if (sha256Hex(slice) !== chunk.text_sha256) {
        throw new KnowledgeFlowError(
          'invalid_parameters',
          'SUBMISSION_SCHEMA_VIOLATION',
          `参数无效：文件 ${batch.flow_id} 第 ${i + 1} 个切片文本摘要 text_sha256 与 Hub 留存原文片段不一致。`,
          '不要篡改切片内容，按原件原文计算 sha256 后重试',
        );
      }
      try {
        UTF8_STRICT.decode(slice);
      } catch {
        throw new KnowledgeFlowError(
          'invalid_parameters',
          'SUBMISSION_SCHEMA_VIOLATION',
          `参数无效：文件 ${batch.flow_id} 第 ${i + 1} 个切片字节范围落在多字节 UTF-8 字符中间。`,
          '对齐 UTF-8 字符边界重新切片后写入',
        );
      }
    }

    const stored = await this.#context.store.putClaim(SCHEMAS.ragIngest, 'declared', batch, [
      { key: INDEX.ragIngest, value: batch.flow_id },
    ]);
    this.#context.onCacheUpdated?.([`circle-flow://${encodeURIComponent(batch.flow_id)}`]);
    return { record: stored.digest, flow_id: batch.flow_id, chunks: batch.chunks.length };
  }

  /** Executes zero-model deterministic similarity / lexical / connector retrieval and records audit provenance. */
  async retrieve(caller: Principal, query: FlowRetrieveQuery): Promise<RagRetrieveResult> {
    await this.#activeUser(caller);
    const flowRec = await this.#latestDefinitionRecord(query.flow_id);
    if (flowRec === null) {
      throw new KnowledgeFlowError(
        'not_found',
        'SOURCE_ABSENT',
        `不存在：未找到目标知识库 ${query.flow_id}。`,
        '先配置或列出可用的自定义知识库后重试',
      );
    }
    const flow = flowRec.body;
    if (!(await this.#canReadFlow(caller, flow))) {
      throw new KnowledgeFlowError(
        'permission_denied',
        'SOURCE_NOT_PERMITTED',
        `无权限：当前账户不是知识库 ${flow.id} 的维护者（维护者：${flow.maintainer}），或无权访问私人空间内容。`,
        PROTOCOL_CODES.SOURCE_NOT_PERMITTED.fix,
      );
    }

    const topK = Math.max(1, Math.min(50, query.top_k ?? 5));
    const minScore = query.min_score ?? 0.15;
    const searchedSources: string[] = [];
    const hits: RagRetrieveResult['hits'] = [];
    let partialFailure = false;

    if (flow.source.kind === 'rag') {
      searchedSources.push(...flow.source.source_refs);
      const batchRecords = await this.#context.store.all<unknown>({ key: INDEX.ragIngest, value: flow.id, kind: 'claim' });
      const scored: Array<{ chunk_id: string; text: string; score: number; provenance_ref: string }> = [];
      for (const rec of batchRecords) {
        if (rec.schema !== SCHEMAS.ragIngest) continue;
        const parsedBatch = RagIngestBatch.safeParse(rec.body);
        if (!parsedBatch.success) continue;
        const batch = parsedBatch.data;
        if (query.query_vector !== undefined && query.query_vector.length !== batch.dimensions) {
          throw new KnowledgeFlowError(
            'invalid_parameters',
            'SUBMISSION_SCHEMA_VIOLATION',
            `参数无效：查询向量维度 ${query.query_vector.length} 与知识库 ${flow.id} 已写入维度 ${batch.dimensions} 不一致。`,
            '使用与知识库相同的客户端 Embedding 模型生成查询向量后重试',
          );
        }
        for (let idx = 0; idx < batch.chunks.length; idx++) {
          const chunk = batch.chunks[idx]!;
          if (!searchedSources.includes(chunk.source_ref)) searchedSources.push(chunk.source_ref);
          const sha = parseSrcSha(chunk.source_ref);
          if (!sha) { partialFailure = true; continue; }
          const bytes = await this.#context.records.objects.get(sha);
          if (bytes === null || chunk.utf8_end > bytes.byteLength) { partialFailure = true; continue; }
          const slice = bytes.subarray(chunk.utf8_start, chunk.utf8_end);
          if (sha256Hex(slice) !== chunk.text_sha256) { partialFailure = true; continue; }
          const text = Buffer.from(slice).toString('utf8').slice(0, 32768);
          const score =
            query.query_vector !== undefined
              ? cosineSimilarity(query.query_vector, chunk.vector)
              : query.query_text !== undefined
                ? lexicalScore(query.query_text, text)
                : 0;
          if (score >= minScore) {
            scored.push({
              chunk_id: `${rec.digest.slice(0, 12)}:${idx}`,
              text,
              score: Number(score.toFixed(6)),
              provenance_ref: `${chunk.source_ref}#utf8=${chunk.utf8_start}-${chunk.utf8_end}`,
            });
          }
        }
      }
      scored.sort((a, b) => b.score - a.score || a.chunk_id.localeCompare(b.chunk_id));
      hits.push(...scored.slice(0, topK));
    } else if (flow.source.kind === 'plain_text' || flow.source.kind === 'circle_memory') {
      const refs = flow.source.kind === 'plain_text' ? flow.source.source_refs : [flow.source.snapshot_ref];
      searchedSources.push(...refs);
      const candidates: Array<{ chunk_id: string; text: string; score: number; provenance_ref: string }> = [];
      for (const ref of refs) {
        const sha = parseSrcSha(ref);
        const bytes = sha ? await this.#context.records.objects.get(sha) : null;
        if (!sha || bytes === null) { partialFailure = true; continue; }
        const spans = splitUtf8Paragraphs(bytes);
        for (let idx = 0; idx < spans.length; idx++) {
          const span = spans[idx]!;
          const score = query.query_text ? lexicalScore(query.query_text, span.text) : 1;
          if (score >= minScore) {
            candidates.push({
              chunk_id: `${sha.slice(0, 12)}:${idx}`,
              text: span.text,
              score: Number(score.toFixed(6)),
              provenance_ref: `${ref}#utf8=${span.utf8_start}-${span.utf8_end}`,
            });
          }
        }
      }
      candidates.sort((a, b) => b.score - a.score || a.chunk_id.localeCompare(b.chunk_id));
      hits.push(...candidates.slice(0, topK));
    } else {
      const locators =
        flow.source.kind === 'mcp_platform'
          ? flow.source.locators
          : [`${flow.source.resource_id}:${flow.source.collection}`];
      const externalHits: Array<{ chunk_id: string; text: string; score: number; provenance_ref: string }> = [];
      for (const locator of locators) {
        searchedSources.push(locator);
        const read = await this.#context.external.read(locator, {
          principal: caller,
          run: null,
          purpose: 'custom flow retrieve',
        });
        if (!read.ok) {
          partialFailure = true;
          continue;
        }
        const art = read.artifacts.find((a) => a.name === 'original') ?? read.artifacts[0];
        if (!art) continue;
        const bytes = await this.#context.records.objects.get(art.artifact.body.sha256);
        if (bytes === null) continue;
        for (let idx = 0; idx < splitUtf8Paragraphs(bytes).length; idx++) {
          const span = splitUtf8Paragraphs(bytes)[idx]!;
          const score = query.query_text ? lexicalScore(query.query_text, span.text) : 1;
          if (score >= minScore) {
            externalHits.push({
              chunk_id: `${art.artifact.body.sha256.slice(0, 12)}:${idx}`,
              text: span.text,
              score: Number(score.toFixed(6)),
              provenance_ref: `src:${art.artifact.body.sha256}#utf8=${span.utf8_start}-${span.utf8_end}`,
            });
          }
        }
      }
      externalHits.sort((a, b) => b.score - a.score || a.chunk_id.localeCompare(b.chunk_id));
      hits.push(...externalHits.slice(0, topK));
    }

    const evidenceStatus: RagRetrieveResult['evidence_status'] =
      hits.length > 0 ? (partialFailure ? 'partial_search' : 'found') : partialFailure ? 'partial_search' : 'not_in_manual';

    const nowIso = this.#context.now().toISOString();
    const auditInputs = [
      `rec:${flowRec.digest}`,
      ...hits.map((h) => h.provenance_ref).slice(0, 50),
    ];
    const audit = await this.#context.store.putAction({
      action: ACTION.read,
      run: null,
      item: null,
      inputs: auditInputs,
      component: FLOW_COMPONENT,
      lease: null,
      started_at: nowIso,
      ended_at: nowIso,
      result: 'completed',
      error_code: null,
      acceptance: null,
      codes: [],
      detail: {
        flow_id: flow.id,
        evidence_status: evidenceStatus,
        searched_sources: searchedSources.slice(0, 100),
        hits: hits.map((h) => ({ chunk_id: h.chunk_id, score: h.score, provenance_ref: h.provenance_ref })),
      },
    }, [{ key: INDEX.flow, value: flow.id }]);

    return RagRetrieveResult.parse({
      schema: SCHEMAS.ragResult,
      flow_id: flow.id,
      evidence_status: evidenceStatus,
      searched_sources: searchedSources.slice(0, 100),
      hits,
      audit_provenance_ref: `rec:${audit.digest}`,
    });
  }

  /** Records an explicit manual-fallback-decision@1 claim when official docs are unavailable (15-2). */
  async recordFallbackDecision(caller: Principal, input: unknown): Promise<FallbackDecisionResult> {
    await this.#activeUser(caller);
    const parsed = ManualFallbackDecision.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new KnowledgeFlowError(
        'invalid_parameters',
        'SUBMISSION_SCHEMA_VIOLATION',
        `参数无效：manual-fallback-decision@1 结构不合法（${issue ? `${issue.path.join('/')} ${issue.message}` : '校验失败'}）。`,
        '检查 product、target_build、checked_platforms 与 decision 后重试',
      );
    }
    const decision = parsed.data;
    if (decision.decision === 'force_continue_with_declared_sources' && (!decision.mounted_sources || decision.mounted_sources.length === 0)) {
      throw new KnowledgeFlowError(
        'invalid_parameters',
        'SUBMISSION_SCHEMA_VIOLATION',
        '参数无效：选择强行继续（force_continue_with_declared_sources）时必须在 mounted_sources 中至少挂载一份研发 Spec、版本库文件或本地上传文档。',
        '挂载至少一份研发 Spec、SVN/版本库路径或上传文件后重试',
      );
    }
    for (const src of decision.mounted_sources ?? []) {
      const sha = parseSrcSha(src.external_or_ref);
      if (sha !== null) {
        const art = await this.#context.records.artifacts.source(caller, sha);
        if (art === null) {
          throw new KnowledgeFlowError(
            'permission_denied',
            'SOURCE_NOT_PERMITTED',
            `无权限：当前账户无权读取补充文档 ${src.external_or_ref}。`,
            PROTOCOL_CODES.SOURCE_NOT_PERMITTED.fix,
          );
        }
      } else {
        const accepted = await this.#context.external.accepts(src.external_or_ref, {
          principal: caller,
          purpose: 'manual fallback supplement check',
        });
        if (!accepted) {
          throw new KnowledgeFlowError(
            'not_found',
            'SOURCE_ABSENT',
            `不存在或未配置来源：补充来源 ${src.external_or_ref} 没有匹配的已接入只读系统。`,
            '检查补充来源标识（<系统>:<类型>:<路径>）或改为本地上传',
          );
        }
      }
    }
    const stored = await this.#context.store.putClaim(SCHEMAS.manualFallback, 'declared', decision, [
      { key: INDEX.manualFallback, value: `${decision.product}/${decision.target_build}` },
    ]);
    return { record: stored.digest, decision };
  }

  /** Reads the latest manual-fallback-decision@1 recorded for a product build, if any. */
  async latestFallbackDecision(caller: Principal, product: string, targetBuild: string): Promise<FallbackDecisionResult | null> {
    await this.#activeUser(caller);
    const rec = await this.#context.store.newest<unknown>({
      key: INDEX.manualFallback,
      value: `${product}/${targetBuild}`,
      kind: 'claim',
    });
    if (rec === null || rec.schema !== SCHEMAS.manualFallback) return null;
    const parsed = ManualFallbackDecision.safeParse(rec.body);
    return parsed.success ? { record: rec.digest, decision: parsed.data } : null;
  }
}
