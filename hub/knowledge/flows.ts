// Self-service knowledge flows (08-2, 08-7, 15-2):
// - Registers knowledge-flow@1 definitions across 5 source kinds (mcp_platform, rag, plain_text, circle_memory, external_kb).
// - A base is built by the accepted run of its maintainer: the caller is the maintainer, whatever the definition names, and a
//   definition that names somebody else is refused (acceptManifest, which the run engine calls when it accepts such a run).
// - Enforces maintainer ownership and two-level visibility: a base is personal (its maintainer alone reads, lists and asks it,
//   an administrator included) until an administrator decides it general (setVisibility); what a definition says of its own
//   visibility is only a request.
// - Stores pre-computed client vectors (rag-ingest-batch@1) verified against the stored originals.
// - Performs deterministic cosine similarity & lexical retrieval in Hub with ZERO LLM or embedding model calls.
// - Answers a search by words (search) and gives the supplements a version's knowledge carries for one reader (supplementsOf).
// - Records manual-fallback-decision@1 (15-2) when official docs are absent and user chooses waiting or declared supplements.
import { PROTOCOL_CODES, formatCallError, type ProtocolCode } from '../../contracts/generated/protocol.ts';
import type { CallErrorCategory, KnowledgeSearchScope } from '../../contracts/generated/vocabulary.ts';
import type { ProtocolError } from '../../contracts/src/common.ts';
import {
  KNOWLEDGE_FLOW_SCHEMA,
  KNOWLEDGE_FLOW_VISIBILITY_SCHEMA,
  KnowledgeFlowDefinition,
  KnowledgeFlowVisibilityDecision,
  ManualFallbackDecision,
  RagIngestBatch,
  RagRetrieveResult,
} from '../../contracts/src/knowledge.ts';
import { disclosedExistence, isAdmin, sha256Hex, type Principal, type StoredRecord, type User } from '../records/api.ts';
import { UNAVAILABLE_MESSAGE } from '../refs/api.ts';
import type { KnowledgeContext } from './context.ts';
import { ACTION, INDEX, SCHEMAS } from './store.ts';

export type KnowledgeFlowErrorCategory = CallErrorCategory;

export class KnowledgeFlowError extends Error {
  readonly category: KnowledgeFlowErrorCategory;
  readonly code: ProtocolCode;
  readonly nextAction: string;
  /** The real cause of a neutral answer: for the administrator's call log, never for the caller. */
  adminNote?: string;

  constructor(category: KnowledgeFlowErrorCategory, code: ProtocolCode, message: string, nextAction: string) {
    super(message);
    this.name = 'KnowledgeFlowError';
    this.category = category;
    this.code = code;
    this.nextAction = nextAction;
  }
}

/** Who may use a base: its maintainer alone, or every member who may read the product it belongs to (the public space). */
export type FlowVisibility = 'personal' | 'public';
export type FlowKind = KnowledgeFlowDefinition['source']['kind'];

/** The five kinds of source in the owner's words (goal page, step 08). */
const FLOW_KIND_LABEL: Record<FlowKind, string> = {
  mcp_platform: '连接的系统里现有的内容和结构',
  rag: 'RAG 知识库（切片和向量）',
  plain_text: '纯文本文档',
  circle_memory: 'Circle 的记忆',
  external_kb: '外部知识库',
};
export const flowKindLabel = (kind: FlowKind): string => FLOW_KIND_LABEL[kind];

export interface FlowRecordResult {
  record: string;
  flow: KnowledgeFlowDefinition;
  /** Who may use the base now. The definition's own visibility is only what its maintainer asked for. */
  visibility: FlowVisibility;
}

/** What an administrator sees of a base: that it exists and who keeps it, never what is in it. */
export interface FlowSummary {
  id: string;
  title: string;
  maintainer: string;
  kind: FlowKind;
  /** What the maintainer's definition asks for, and what is in force. */
  asked_visibility: FlowVisibility;
  visibility: FlowVisibility;
  product_scope: string | null;
  version_line: string | null;
  registered_at: string;
  decided_by: string | null;
  decided_at: string | null;
}

export interface FlowVisibilityResult {
  record: string;
  flow: string;
  visibility: FlowVisibility;
  /** The visibility in force before this decision. */
  before: FlowVisibility;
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

/** What the accepted manifest of a run did. */
export type FlowManifestOutcome =
  | ({ kind: 'definition' } & FlowRecordResult)
  | ({ kind: 'vectors' } & RagIngestResult & { embedding_model: string; dimensions: number })
  | ({ kind: 'fallback' } & FallbackDecisionResult)
  | { kind: 'none' };

/** One passage of a base that matched a search by words; the shape of a hit of the space search (contracts/src/spaces.ts). */
export interface FlowSearchHit {
  space: string;
  root: string;
  path: string;
  entry: string;
  reference: string;
  status: 'unverified';
  statement: string;
  kind: 'observation';
}

export interface FlowSearchResult {
  /** The best of them, at most FLOW_SEARCH_LIMIT. */
  matches: FlowSearchHit[];
  /** How many passages hold the words in all. */
  total: number;
  warnings: ProtocolError[];
}

/** What a version's knowledge carries for one reader besides its own tree: the sources of the reader's bases, read now. */
export interface FlowSupplement {
  flow: string;
  title: string;
  sources: Array<{ label: string; reference: string | null; text: string | null; truncated: boolean; unread: string | null }>;
}

export interface FlowSupplements {
  supplements: FlowSupplement[];
  /** The real causes of what could not be read, for the administrator's call log. */
  notes: string[];
}

/** Where a root belongs: the product, the version line and the build of a composition that made it. */
export interface RootScope {
  product: string;
  line: string | null;
  build: string | null;
}

export interface KnowledgeFlowOptions {
  /** The versions a knowledge root is the knowledge of; absent: a root has no scope and no base is attached to it. */
  rootScopes?: (root: string) => Promise<readonly RootScope[]>;
}

type OriginalRead = { ok: true; bytes: Uint8Array; name: string | null; author: string | null } | { ok: false; reason: 'unreadable' | 'withheld' | 'too_large' | 'damaged'; why: string };

const UTF8_STRICT = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
/** Bytes of originals one search reads over all bases; a base left unread is named in the warnings. */
export const FLOW_SEARCH_BYTES = 16 * 1024 * 1024;
/** The largest original of a base a search or a version read takes in. */
export const FLOW_DOCUMENT_BYTES = 4 * 1024 * 1024;
/** Passages one search answers. */
export const FLOW_SEARCH_LIMIT = 30;
/** Characters of one passage a search answers, and of one source a version read shows. */
const HIT_CHARACTERS = 8192;
const SOURCE_CHARACTERS = 32768;
/** The share of the words of a search a passage must hold to count as found. */
const SEARCH_SHARE = 0.5;
const NEUTRAL_FIX = '无；真实原因只在管理员日志里';
const FLOW_COMPONENT = 'knowledge.flows@1';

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

/** An error whose message is the category word, the fact and the next step, the one form of a call error. */
function refuse(category: CallErrorCategory, code: ProtocolCode, fact: string, next: string, adminNote?: string): KnowledgeFlowError {
  const error = new KnowledgeFlowError(category, code, formatCallError(category, fact, next), next);
  if (adminNote !== undefined) error.adminNote = adminNote;
  return error;
}

/** A base of another member and a base that is not there answer alike (D05 R[3]); the real cause stays in the log. */
function neutral(note: string): KnowledgeFlowError {
  const error = new KnowledgeFlowError('permission_denied', 'SOURCE_UNAVAILABLE', UNAVAILABLE_MESSAGE, NEUTRAL_FIX);
  error.adminNote = note;
  return error;
}

const cut = (text: string, length: number): string => (text.length > length ? text.slice(0, length) + '…' : text);

/**
 * The uploaded originals a definition names as the content of its base (their `src:` references): the documents the base
 * rests on. They are its maintainer's own: an administrator reads none of them unless the maintainer shares.
 */
export function flowSourceReferences(flow: KnowledgeFlowDefinition): string[] {
  const source = flow.source;
  if (source.kind === 'rag' || source.kind === 'plain_text') return [...source.source_refs];
  if (source.kind === 'circle_memory') return [source.snapshot_ref];
  return [];
}

interface FlowState {
  record: StoredRecord<KnowledgeFlowDefinition>;
  visibility: FlowVisibility;
  decision: StoredRecord<KnowledgeFlowVisibilityDecision> | null;
}

export class KnowledgeFlows {
  readonly #context: KnowledgeContext;
  readonly #options: KnowledgeFlowOptions;

  constructor(context: KnowledgeContext, options: KnowledgeFlowOptions = {}) {
    this.#context = context;
    this.#options = options;
  }

  async #activeUser(principal: Principal): Promise<void> {
    const account = await this.#context.records.principals.get(principal.id);
    if (account === null || account.disabled || account.deleted_at) {
      throw refuse('permission_denied', 'SOURCE_NOT_PERMITTED', '当前账户不可用或已停用，不能使用知识库', PROTOCOL_CODES.SOURCE_NOT_PERMITTED.fix);
    }
  }

  async #activeAdmin(principal: Principal): Promise<void> {
    const account = await this.#context.records.principals.get(principal.id);
    if (account === null || account.disabled || account.deleted_at || !isAdmin(account)) {
      throw refuse('permission_denied', 'SOURCE_NOT_PERMITTED', '只有管理员能看用户建了哪些知识库、决定谁能用', '请管理员来做，或换管理员账户重试');
    }
  }

  async #latestDefinitionRecord(id: string): Promise<StoredRecord<KnowledgeFlowDefinition> | null> {
    const record = await this.#context.store.newest<unknown>({ key: INDEX.flow, value: id, kind: 'claim' }, (row) => row.schema === KNOWLEDGE_FLOW_SCHEMA && KnowledgeFlowDefinition.safeParse(row.body).success);
    return record === null ? null : (record as StoredRecord<KnowledgeFlowDefinition>);
  }

  /** Every decision of the administrators, the newest of each flow. */
  async #decisions(): Promise<Map<string, StoredRecord<KnowledgeFlowVisibilityDecision>>> {
    const rows = await this.#context.store.all<unknown>({ key: INDEX.flowDecisionAll, value: '1', kind: 'claim' });
    const newest = new Map<string, StoredRecord<KnowledgeFlowVisibilityDecision>>();
    for (const row of rows) {
      if (row.schema !== KNOWLEDGE_FLOW_VISIBILITY_SCHEMA) continue;
      const parsed = KnowledgeFlowVisibilityDecision.safeParse(row.body);
      if (parsed.success) newest.set(parsed.data.flow, row as StoredRecord<KnowledgeFlowVisibilityDecision>);
    }
    return newest;
  }

  #stateOf(record: StoredRecord<KnowledgeFlowDefinition>, decision: StoredRecord<KnowledgeFlowVisibilityDecision> | undefined): FlowState {
    // A decision binds the maintainer it was made for: a base of another maintainer starts personal again.
    const applies = decision !== undefined && decision.body.maintainer === record.body.maintainer;
    return { record, visibility: applies ? decision.body.visibility : 'personal', decision: applies ? decision : null };
  }

  async #state(id: string): Promise<FlowState | null> {
    const record = await this.#latestDefinitionRecord(id);
    if (record === null) return null;
    const decision = await this.#context.store.newest<unknown>({ key: INDEX.flowDecision, value: id, kind: 'claim' }, (row) => row.schema === KNOWLEDGE_FLOW_VISIBILITY_SCHEMA && KnowledgeFlowVisibilityDecision.safeParse(row.body).success);
    return this.#stateOf(record, (decision ?? undefined) as StoredRecord<KnowledgeFlowVisibilityDecision> | undefined);
  }

  async #allStates(): Promise<FlowState[]> {
    const all = await this.#context.store.all<unknown>({ key: INDEX.flowAll, value: '1', kind: 'claim' });
    const latest = new Map<string, StoredRecord<KnowledgeFlowDefinition>>();
    for (const row of all) {
      if (row.schema !== KNOWLEDGE_FLOW_SCHEMA) continue;
      const parsed = KnowledgeFlowDefinition.safeParse(row.body);
      if (parsed.success) latest.set(parsed.data.id, row as StoredRecord<KnowledgeFlowDefinition>);
    }
    if (latest.size === 0) return [];
    const decisions = await this.#decisions();
    return [...latest.values()].map((record) => this.#stateOf(record, decisions.get(record.body.id))).sort((a, b) => a.record.body.id.localeCompare(b.record.body.id));
  }

  /** The maintainer as the account is now, or null when it is disabled or deleted (the shares of a frozen member are paused). */
  #activeMaintainer(flow: KnowledgeFlowDefinition, seen: Map<string, Promise<User | null>>): Promise<User | null> {
    let held = seen.get(flow.maintainer);
    if (held === undefined) {
      held = this.#context.records.principals.get(flow.maintainer).then((account) => (account === null || account.disabled || account.deleted_at ? null : account));
      seen.set(flow.maintainer, held);
    }
    return held;
  }

  async #canRead(caller: Principal, state: FlowState, seen: Map<string, Promise<User | null>> = new Map()): Promise<boolean> {
    const flow = state.record.body;
    // Personal is strictly the maintainer's: no other member and no administrator reads, lists or asks it.
    if (state.visibility === 'personal') return flow.maintainer === caller.id;
    if ((await this.#activeMaintainer(flow, seen)) === null) return false;
    if (flow.product_scope && caller.role !== 'admin') {
      const products = await this.#context.packs.products();
      if (products.some((p) => p.product.id === flow.product_scope)) {
        const readable = await this.#context.packs.readableProducts(caller);
        return readable.has(flow.product_scope);
      }
    }
    return true;
  }

  /** The bytes of one original of a base as a model may read them, read with the permission of the one whose original it is. */
  async #original(reader: Principal, sha: string): Promise<OriginalRead> {
    let source: Awaited<ReturnType<KnowledgeContext['records']['artifacts']['source']>>;
    try {
      source = await this.#context.records.artifacts.source(reader, sha, { consumer: 'model' });
    } catch {
      return { ok: false, reason: 'damaged', why: '原件的字节缺失，或与它的摘要不符' };
    }
    if (source === null) return { ok: false, reason: 'unreadable', why: '读不到这份原件' };
    if (source.bytes === null) return { ok: false, reason: 'withheld', why: source.note ?? '这份原件的读取级别不让模型读它的文字' };
    if (source.bytes.byteLength > FLOW_DOCUMENT_BYTES) return { ok: false, reason: 'too_large', why: `这份原件有 ${source.bytes.byteLength} 字节，超过读取上限 ${FLOW_DOCUMENT_BYTES} 字节` };
    return { ok: true, bytes: source.bytes, name: source.artifact.body.name, author: source.artifact.body.author?.user ?? null };
  }

  /**
   * An original of a general base as the one who asks may take it. The maintainer published his own uploads with the base and an
   * administrator opened the base; an original somebody else only shared with him is not lent to everybody through his base: the
   * one who asks gets it only when he may read it himself.
   */
  async #lent(asker: Principal, maintainer: User, sha: string): Promise<OriginalRead> {
    const read = await this.#original(maintainer, sha);
    if (!read.ok || asker.id === maintainer.id || read.author === maintainer.id) return read;
    const own = await this.#original(asker, sha);
    return own.ok ? own : { ok: false, reason: 'unreadable', why: '这份原件不是维护人自己上传的，读它的人自己也读不到' };
  }

  /** Why an original cannot be a source of the caller's base; another member's personal upload answers like one that is not there. */
  async #unusableSource(caller: Principal, ref: string, sha: string | null, read: OriginalRead | null): Promise<KnowledgeFlowError> {
    if (sha === null) return refuse('invalid_parameters', 'SUBMISSION_SCHEMA_VIOLATION', `来源 ${cut(ref, 80)} 不是上传文件的引用`, '先用 upload_file 上传，再写它返回的引用');
    if (read !== null && !read.ok && read.reason === 'damaged') return refuse('temporarily_unavailable', 'SOURCE_INTEGRITY_UNPROVEN', `原件 ${ref} 的字节缺失，或与它的摘要不符`, PROTOCOL_CODES.SOURCE_INTEGRITY_UNPROVEN.fix);
    if (read !== null && !read.ok && (read.reason === 'withheld' || read.reason === 'too_large')) {
      return refuse('invalid_parameters', 'SUBMISSION_SCHEMA_VIOLATION', `原件 ${ref} 不能做知识库的来源：${read.why}`, '换一份模型能读文字、大小在上限内的原件');
    }
    const existence = disclosedExistence(caller.id, await this.#context.records.artifacts.records(sha));
    if (existence === 'neutral') return neutral(`${caller.id} named the original ${ref}, which is another account's personal content, as a source of a knowledge flow`);
    if (existence === 'absent') return refuse('not_found', 'SOURCE_ABSENT', `Hub 里没有原件 ${ref}`, '先用 upload_file 上传，再按它返回的引用建知识库');
    return refuse('permission_denied', 'SOURCE_NOT_PERMITTED', `当前账户没有读取原件 ${ref} 的权限`, '请上传的人或管理员分享这份原件后再建知识库');
  }

  /** Creates or updates a knowledge-flow@1 definition after enforcing maintainer and source ACLs. */
  async register(caller: Principal, input: unknown): Promise<FlowRecordResult> {
    await this.#activeUser(caller);
    const parsed = KnowledgeFlowDefinition.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const reason = issue ? `${issue.path.join('/')} ${issue.message}` : '结构校验未通过';
      throw refuse('invalid_parameters', 'SUBMISSION_SCHEMA_VIOLATION', `${KNOWLEDGE_FLOW_SCHEMA} 定义格式不合法（${reason}）`, '检查来源与字段配置后重试');
    }
    const def = parsed.data;
    if (def.maintainer !== caller.id) {
      throw refuse('permission_denied', 'SOURCE_NOT_PERMITTED', `知识库 ${def.id} 的维护人只能是当前账户自己，定义里写的是另一个账户`, '把定义里的 maintainer 改成自己的账户；知识库谁建谁维护，不能替别人建');
    }

    const existing = await this.#latestDefinitionRecord(def.id);
    if (existing !== null && existing.body.maintainer !== caller.id) {
      throw refuse('permission_denied', 'SOURCE_NOT_PERMITTED', `知识库标识 ${def.id} 已被占用，当前账户不能用它建库，也不能改它`, '换一个知识库标识', `${caller.id} tried to register the id ${def.id} of the knowledge flow kept by ${existing.body.maintainer}`);
    }

    for (const ref of flowSourceReferences(def)) {
      const sha = parseSrcSha(ref);
      const read = sha === null ? null : await this.#original(caller, sha);
      if (sha === null || read === null || !read.ok) throw await this.#unusableSource(caller, ref, sha, read);
    }

    const stored = await this.#context.store.putClaim(KNOWLEDGE_FLOW_SCHEMA, 'declared', def, [
      { key: INDEX.flow, value: def.id },
      { key: INDEX.flowAll, value: '1' },
    ]);
    this.#context.onCacheUpdated?.([`circle-flow://${encodeURIComponent(def.id)}`]);
    const state = await this.#state(def.id);
    return { record: stored.digest, flow: def, visibility: state?.visibility ?? 'personal' };
  }

  /**
   * What a run of a workflow that builds knowledge bases does when the Hub accepts it (the workflow declares knowledge_flow):
   * registers the definition, writes the vectors or records the choice the document holds, for the runner and for no one else.
   */
  async acceptManifest(caller: Principal, manifest: unknown): Promise<FlowManifestOutcome> {
    const schema = manifest !== null && typeof manifest === 'object' && !Array.isArray(manifest) ? (manifest as { schema?: unknown }).schema : undefined;
    if (schema === KNOWLEDGE_FLOW_SCHEMA) return { kind: 'definition', ...(await this.register(caller, manifest)) };
    if (schema === 'rag-ingest-batch@1') {
      const done = await this.ingestVectors(caller, manifest);
      const batch = manifest as { embedding_model: string; dimensions: number };
      return { kind: 'vectors', ...done, embedding_model: batch.embedding_model, dimensions: batch.dimensions };
    }
    if (schema === 'manual-fallback-decision@1') return { kind: 'fallback', ...(await this.recordFallbackDecision(caller, manifest)) };
    await this.#activeUser(caller);
    return { kind: 'none' };
  }

  /** Reads one flow definition visible to caller, or null when missing/unauthorized. */
  async get(caller: Principal, flowId: string): Promise<FlowRecordResult | null> {
    await this.#activeUser(caller);
    const state = await this.#state(flowId);
    if (state === null) return null;
    if (!(await this.#canRead(caller, state))) return null;
    return { record: state.record.digest, flow: state.record.body, visibility: state.visibility };
  }

  /** Lists all latest flow definitions visible to caller: his own, and the general ones he may read. */
  async list(caller: Principal, filter: { product?: string; visibility?: FlowVisibility } = {}): Promise<FlowRecordResult[]> {
    await this.#activeUser(caller);
    const seen = new Map<string, Promise<User | null>>();
    const out: FlowRecordResult[] = [];
    for (const state of await this.#allStates()) {
      const def = state.record.body;
      if (filter.visibility !== undefined && state.visibility !== filter.visibility) continue;
      if (filter.product !== undefined && def.product_scope !== filter.product) continue;
      if (!(await this.#canRead(caller, state, seen))) continue;
      out.push({ record: state.record.digest, flow: def, visibility: state.visibility });
    }
    return out;
  }

  /** For an administrator: every base that exists, who keeps it and who may use it now; nothing of what is in it. */
  async listAll(admin: Principal): Promise<FlowSummary[]> {
    await this.#activeAdmin(admin);
    return (await this.#allStates()).map((state) => ({
      id: state.record.body.id,
      title: state.record.body.title,
      maintainer: state.record.body.maintainer,
      kind: state.record.body.source.kind,
      asked_visibility: state.record.body.visibility,
      visibility: state.visibility,
      product_scope: state.record.body.product_scope ?? null,
      version_line: state.record.body.version_line ?? null,
      registered_at: state.record.created_at,
      decided_by: state.decision?.body.decided_by ?? null,
      decided_at: state.decision?.body.decided_at ?? null,
    }));
  }

  /** An administrator decides who may use a base: its maintainer alone (personal) or everybody who may read its product (public). */
  async setVisibility(admin: Principal, flowId: string, visibility: FlowVisibility, reason?: string): Promise<FlowVisibilityResult> {
    await this.#activeAdmin(admin);
    const state = await this.#state(flowId);
    if (state === null) throw refuse('not_found', 'SOURCE_ABSENT', `没有知识库 ${cut(flowId, 80)}`, '用 circle-hub knowledge flows 看用户建了哪些知识库');
    const note = reason?.trim();
    const decision = KnowledgeFlowVisibilityDecision.parse({
      schema: KNOWLEDGE_FLOW_VISIBILITY_SCHEMA,
      flow: flowId,
      maintainer: state.record.body.maintainer,
      visibility,
      decided_by: admin.id,
      decided_at: this.#context.now().toISOString(),
      ...(note ? { reason: note } : {}),
    });
    const stored = await this.#context.store.putClaim(KNOWLEDGE_FLOW_VISIBILITY_SCHEMA, 'declared', decision, [
      { key: INDEX.flowDecision, value: flowId },
      { key: INDEX.flowDecisionAll, value: '1' },
    ]);
    this.#context.onCacheUpdated?.([`circle-flow://${encodeURIComponent(flowId)}`]);
    return { record: stored.digest, flow: flowId, visibility, before: state.visibility };
  }

  /** Stores client-computed chunk vectors after verifying maintainer ownership, dimensions, and the slices against the stored originals. */
  async ingestVectors(caller: Principal, input: unknown): Promise<RagIngestResult> {
    await this.#activeUser(caller);
    const parsed = RagIngestBatch.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const named = typeof (input as { flow_id?: unknown } | null)?.flow_id === 'string' ? (input as { flow_id: string }).flow_id : 'rag-ingest-batch';
      throw refuse(
        'invalid_parameters',
        'SUBMISSION_SCHEMA_VIOLATION',
        `文件 ${cut(named, 80)} 解析失败（${issue ? `${issue.path.join('/')} ${issue.message}` : '结构不合要求'}）`,
        '检查导出是否完整，并确认向量模型和维度与知识库的配置一致',
      );
    }
    const batch = parsed.data;
    const state = await this.#state(batch.flow_id);
    // A base that is not there and a base of another member answer alike.
    if (state === null || state.record.body.maintainer !== caller.id) {
      throw neutral(`${caller.id} wrote vectors to the knowledge flow ${batch.flow_id}, ${state === null ? 'which does not exist' : `which is kept by ${state.record.body.maintainer}`}`);
    }
    const flow = state.record.body;
    if (flow.source.kind !== 'rag') {
      throw refuse('invalid_parameters', 'SUBMISSION_SCHEMA_VIOLATION', `知识库 ${flow.id} 的来源是${flowKindLabel(flow.source.kind)}，不能写入向量切片`, '向量切片只写进来源是 RAG 的知识库');
    }
    if (flow.source.embedding_model !== batch.embedding_model || (flow.source.dimensions !== undefined && flow.source.dimensions !== batch.dimensions)) {
      throw refuse(
        'invalid_parameters',
        'SUBMISSION_SCHEMA_VIOLATION',
        `文件 ${batch.flow_id} 的向量模型 ${batch.embedding_model}（${batch.dimensions} 维）与知识库配置的 ${flow.source.embedding_model}（${flow.source.dimensions ?? '维数未限'}）不一致`,
        '统一客户端用的向量模型和维度后重新写入',
      );
    }

    const originals = new Map<string, OriginalRead>();
    for (let i = 0; i < batch.chunks.length; i++) {
      const chunk = batch.chunks[i]!;
      if (chunk.vector.length !== batch.dimensions) {
        throw refuse(
          'invalid_parameters',
          'SUBMISSION_SCHEMA_VIOLATION',
          `文件 ${batch.flow_id} 第 ${i + 1} 个切片的向量有 ${chunk.vector.length} 维，声明的是 ${batch.dimensions} 维`,
          '重新导出这一批切片的向量后写入',
        );
      }
      const sha = parseSrcSha(chunk.source_ref);
      let read: OriginalRead | null = null;
      if (sha !== null) {
        read = originals.get(sha) ?? (await this.#original(caller, sha));
        originals.set(sha, read);
      }
      if (sha === null || read === null || !read.ok) throw await this.#unusableSource(caller, chunk.source_ref, sha, read);
      const bytes = read.bytes;
      if (chunk.utf8_start < 0 || chunk.utf8_end <= chunk.utf8_start || chunk.utf8_end > bytes.byteLength) {
        throw refuse(
          'invalid_parameters',
          'SUBMISSION_SCHEMA_VIOLATION',
          `文件 ${batch.flow_id} 第 ${i + 1} 个切片的字节范围 [${chunk.utf8_start}, ${chunk.utf8_end}) 超出原件的 ${bytes.byteLength} 字节`,
          '按原件的 UTF-8 字节重新切块后写入',
        );
      }
      const slice = bytes.subarray(chunk.utf8_start, chunk.utf8_end);
      if (sha256Hex(slice) !== chunk.text_sha256) {
        throw refuse(
          'invalid_parameters',
          'SUBMISSION_SCHEMA_VIOLATION',
          `文件 ${batch.flow_id} 第 ${i + 1} 个切片的文本摘要 text_sha256 与 Hub 存的原文片段不一致`,
          '不要改切片的内容，按原件的原文重新算摘要后写入',
        );
      }
      try {
        UTF8_STRICT.decode(slice);
      } catch {
        throw refuse('invalid_parameters', 'SUBMISSION_SCHEMA_VIOLATION', `文件 ${batch.flow_id} 第 ${i + 1} 个切片的字节范围落在多字节字符中间`, '对齐 UTF-8 字符边界重新切块后写入');
      }
    }

    const stored = await this.#context.store.putClaim(SCHEMAS.ragIngest, 'declared', batch, [{ key: INDEX.ragIngest, value: batch.flow_id }]);
    this.#context.onCacheUpdated?.([`circle-flow://${encodeURIComponent(batch.flow_id)}`]);
    return { record: stored.digest, flow_id: batch.flow_id, chunks: batch.chunks.length };
  }

  /** The text of one object of a connected system as the caller may read it to a model, or why it could not be read. */
  async #externalText(caller: Principal, locator: string, purpose: string): Promise<{ ok: true; sha256: string; bytes: Uint8Array; name: string | null } | { ok: false; absent: boolean; why: string }> {
    let read: Awaited<ReturnType<KnowledgeContext['external']['read']>>;
    try {
      read = await this.#context.external.read(locator, { principal: caller, run: null, purpose });
    } catch (error) {
      return { ok: false, absent: false, why: error instanceof Error ? error.message : String(error) };
    }
    if (!read.ok) return { ok: false, absent: false, why: read.reason };
    if (read.absent !== undefined) return { ok: false, absent: true, why: '系统上没有这个对象' };
    const artifact = read.artifacts.find((a) => a.name === 'original') ?? read.artifacts[0];
    if (artifact === undefined) return { ok: false, absent: false, why: '读到的结果里没有原件' };
    const sha256 = artifact.artifact.body.sha256;
    let source: Awaited<ReturnType<KnowledgeContext['records']['artifacts']['source']>>;
    try {
      source = await this.#context.records.artifacts.source(caller, sha256, { consumer: 'model', record: artifact.artifact.digest });
    } catch {
      return { ok: false, absent: false, why: '读到的原件字节缺失，或与它的摘要不符' };
    }
    if (source === null || source.bytes === null) return { ok: false, absent: false, why: source?.note ?? '读到了，但读取级别不让模型读它的文字' };
    if (source.bytes.byteLength > FLOW_DOCUMENT_BYTES) return { ok: false, absent: false, why: `读到的原件有 ${source.bytes.byteLength} 字节，超过读取上限 ${FLOW_DOCUMENT_BYTES} 字节` };
    return { ok: true, sha256, bytes: source.bytes, name: artifact.artifact.body.name };
  }

  /** Executes zero-model deterministic similarity / lexical / connector retrieval and records audit provenance. */
  async retrieve(caller: Principal, query: FlowRetrieveQuery): Promise<RagRetrieveResult> {
    await this.#activeUser(caller);
    const state = await this.#state(query.flow_id);
    // A base of another member's and a base that is not there answer alike.
    if (state === null || !(await this.#canRead(caller, state))) {
      throw neutral(`${caller.id} retrieved from the knowledge flow ${query.flow_id}, ${state === null ? 'which does not exist' : `which is kept by ${state.record.body.maintainer} and not general`}`);
    }
    const flowRec = state.record;
    const flow = flowRec.body;
    const maintainer = await this.#activeMaintainer(flow, new Map());

    const topK = Math.max(1, Math.min(50, query.top_k ?? 5));
    const minScore = query.min_score ?? 0.15;
    const searchedSources: string[] = [];
    const hits: RagRetrieveResult['hits'] = [];
    let partialFailure = false;
    const originals = new Map<string, OriginalRead>();
    const originalOf = async (sha: string): Promise<OriginalRead> => {
      if (maintainer === null) return { ok: false, reason: 'unreadable', why: '维护人的账户不可用' };
      let held = originals.get(sha);
      if (held === undefined) {
        held = await this.#lent(caller, maintainer, sha);
        originals.set(sha, held);
      }
      return held;
    };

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
          throw refuse(
            'invalid_parameters',
            'SUBMISSION_SCHEMA_VIOLATION',
            `查询向量有 ${query.query_vector.length} 维，知识库 ${flow.id} 已写入的是 ${batch.dimensions} 维`,
            '用与知识库相同的客户端向量模型生成查询向量后重试',
          );
        }
        for (let idx = 0; idx < batch.chunks.length; idx++) {
          const chunk = batch.chunks[idx]!;
          if (!searchedSources.includes(chunk.source_ref)) searchedSources.push(chunk.source_ref);
          const sha = parseSrcSha(chunk.source_ref);
          const read = sha === null ? null : await originalOf(sha);
          if (sha === null || read === null || !read.ok || chunk.utf8_end > read.bytes.byteLength) {
            partialFailure = true;
            continue;
          }
          const slice = read.bytes.subarray(chunk.utf8_start, chunk.utf8_end);
          if (sha256Hex(slice) !== chunk.text_sha256) {
            partialFailure = true;
            continue;
          }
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
        const read = sha === null ? null : await originalOf(sha);
        if (sha === null || read === null || !read.ok) {
          partialFailure = true;
          continue;
        }
        const spans = splitUtf8Paragraphs(read.bytes);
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
      const locators = flow.source.kind === 'mcp_platform' ? flow.source.locators : [`${flow.source.resource_id}:${flow.source.collection}`];
      const externalHits: Array<{ chunk_id: string; text: string; score: number; provenance_ref: string }> = [];
      for (const locator of locators) {
        searchedSources.push(locator);
        // Read with the permission of the one who asks: a general base never lends the maintainer's access to a system.
        const read = await this.#externalText(caller, locator, 'custom flow retrieve');
        if (!read.ok) {
          partialFailure = true;
          continue;
        }
        const spans = splitUtf8Paragraphs(read.bytes);
        for (let idx = 0; idx < spans.length; idx++) {
          const span = spans[idx]!;
          const score = query.query_text ? lexicalScore(query.query_text, span.text) : 1;
          if (score >= minScore) {
            externalHits.push({
              chunk_id: `${read.sha256.slice(0, 12)}:${idx}`,
              text: span.text,
              score: Number(score.toFixed(6)),
              provenance_ref: `src:${read.sha256}#utf8=${span.utf8_start}-${span.utf8_end}`,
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
    const auditInputs = [`rec:${flowRec.digest}`, ...hits.map((h) => h.provenance_ref).slice(0, 50)];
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

  /**
   * The passages of the bases the caller may ask that hold the words (get_nodes with search): his own personal bases and the
   * general ones. A base whose content is read from a connected system when it is used, a base without vectors and an original
   * that cannot be read are named in the warnings: a search never claims to have looked where it did not.
   */
  async search(caller: Principal, words: string, scope: KnowledgeSearchScope = 'all', limit = FLOW_SEARCH_LIMIT): Promise<FlowSearchResult> {
    await this.#activeUser(caller);
    const result: FlowSearchResult = { matches: [], total: 0, warnings: [] };
    if (scope === 'shared' || words.trim() === '') return result;
    const warn = (row: FlowRecordResult, message: string, fix: string): void => {
      result.warnings.push({ code: 'SOURCE_UNAVAILABLE', path: `/${row.flow.id}`, message: `知识库“${cut(row.flow.title, 60)}”：${message}；未检索该知识库`, fix });
    };
    const found: Array<FlowSearchHit & { score: number }> = [];
    let budget = FLOW_SEARCH_BYTES;
    const seen = new Map<string, Promise<User | null>>();
    for (const row of await this.list(caller)) {
      if (scope === 'personal' && row.visibility !== 'personal') continue;
      if (scope === 'team' && row.visibility !== 'public') continue;
      const flow = row.flow;
      if (flow.source.kind === 'mcp_platform' || flow.source.kind === 'external_kb') {
        warn(row, `内容在${flowKindLabel(flow.source.kind)}里，用到时才按读的人自己的权限去读，按词检索不读它`, '要用它的内容，按它定义里写的来源去读');
        continue;
      }
      const maintainer = await this.#activeMaintainer(flow, seen);
      if (maintainer === null) {
        warn(row, '维护人的账户现在不可用', '请管理员检查维护人的账户');
        continue;
      }
      const space = row.visibility === 'public' ? 'team' : flow.maintainer;
      const originals = new Map<string, OriginalRead>();
      const originalOf = async (sha: string): Promise<OriginalRead> => {
        let held = originals.get(sha);
        if (held === undefined) {
          held = budget <= 0 ? { ok: false, reason: 'too_large', why: '这次检索读过的原件已到字节上限' } : await this.#lent(caller, maintainer, sha);
          if (held.ok) budget -= held.bytes.byteLength;
          originals.set(sha, held);
        }
        return held;
      };
      const unread = new Set<string>();
      const consider = (sha: string, text: string): void => {
        const score = lexicalScore(words, text);
        if (score < SEARCH_SHARE) return;
        found.push({
          space,
          root: row.record,
          path: `/${flow.id}/${sha.slice(0, 12)}`,
          entry: sha256Hex(Buffer.from(text, 'utf8')),
          reference: `src:${sha}`,
          status: 'unverified',
          statement: cut(text, HIT_CHARACTERS),
          kind: 'observation',
          score,
        });
      };
      if (flow.source.kind === 'rag') {
        let chunks = 0;
        for (const rec of await this.#context.store.all<unknown>({ key: INDEX.ragIngest, value: flow.id, kind: 'claim' })) {
          const batch = rec.schema === SCHEMAS.ragIngest ? RagIngestBatch.safeParse(rec.body) : null;
          if (batch === null || !batch.success) continue;
          for (const chunk of batch.data.chunks) {
            chunks++;
            const sha = parseSrcSha(chunk.source_ref);
            const read = sha === null ? null : await originalOf(sha);
            if (sha === null || read === null || !read.ok || chunk.utf8_end > read.bytes.byteLength) {
              unread.add(chunk.source_ref);
              continue;
            }
            const slice = read.bytes.subarray(chunk.utf8_start, chunk.utf8_end);
            if (sha256Hex(slice) !== chunk.text_sha256) {
              unread.add(chunk.source_ref);
              continue;
            }
            consider(sha, Buffer.from(slice).toString('utf8'));
          }
        }
        if (chunks === 0) warn(row, '还没有写入切片和向量', '由建库的人用知识库工作流写入切片和向量');
      } else {
        for (const ref of flow.source.kind === 'plain_text' ? flow.source.source_refs : [flow.source.snapshot_ref]) {
          const sha = parseSrcSha(ref);
          const read = sha === null ? null : await originalOf(sha);
          if (sha === null || read === null || !read.ok) {
            unread.add(ref);
            continue;
          }
          for (const span of splitUtf8Paragraphs(read.bytes)) consider(sha, span.text);
        }
      }
      if (unread.size > 0) warn(row, `有 ${unread.size} 份原件现在读不出（或这次检索已读到字节上限）`, '请建库的人检查这些原件；原件丢失的，管理员从备份恢复');
    }
    found.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path) || a.entry.localeCompare(b.entry));
    result.matches = found.slice(0, limit).map(({ score: _score, ...hit }) => hit);
    result.total = found.length;
    return result;
  }

  /**
   * What the bases of the reader that belong to the version a knowledge root is the knowledge of add to that knowledge for him
   * (15-2): the sources he set for the version, read now with his own permission, never part of the root and never the
   * knowledge of anyone else. A base is attached when its product_scope is the product of the root and its version_line, when
   * it names one, the line of the root.
   */
  async supplementsOf(caller: Principal, root: string, options: { withText?: boolean } = {}): Promise<FlowSupplements> {
    const out: FlowSupplements = { supplements: [], notes: [] };
    // His own bases only, whoever else may use them: what he set for a version is attached for him, and the words say it is his.
    const named = (await this.list(caller)).filter(({ flow }) => flow.maintainer === caller.id && flow.product_scope !== undefined);
    if (named.length === 0) return out;
    const scopes = (await this.#options.rootScopes?.(root)) ?? [];
    const rows = named.filter(({ flow }) => scopes.some((scope) => scope.product === flow.product_scope && (flow.version_line === undefined || flow.version_line === scope.line)));
    const seen = new Map<string, Promise<User | null>>();
    for (const row of rows) {
      const flow = row.flow;
      const supplement: FlowSupplement = { flow: flow.id, title: flow.title, sources: [] };
      out.supplements.push(supplement);
      if (options.withText === false) continue;
      const shown = (label: string, reference: string, bytes: Uint8Array): void => {
        const text = Buffer.from(bytes).toString('utf8');
        supplement.sources.push({ label, reference, text: text.slice(0, SOURCE_CHARACTERS), truncated: text.length > SOURCE_CHARACTERS, unread: null });
      };
      const notRead = (label: string, why: string, note: string): void => {
        supplement.sources.push({ label, reference: null, text: null, truncated: false, unread: why });
        out.notes.push(note);
      };
      if (flow.source.kind === 'mcp_platform' || flow.source.kind === 'external_kb') {
        const locators = flow.source.kind === 'mcp_platform' ? flow.source.locators.slice(0, 20) : [`${flow.source.resource_id}:${flow.source.collection}`];
        for (const locator of locators) {
          const read = await this.#externalText(caller, locator, 'knowledge supplement');
          if (read.ok) shown(read.name ?? locator, `src:${read.sha256}`, read.bytes);
          else notRead(locator, read.absent ? '系统上没有这个对象' : '现在读不到（对你不可用，或系统暂时读不出）', `${caller.id} read ${locator} for the knowledge flow ${flow.id}: ${read.why}`);
        }
        continue;
      }
      const maintainer = await this.#activeMaintainer(flow, seen);
      if (maintainer === null) {
        notRead(flow.title, '维护人的账户现在不可用', `the maintainer ${flow.maintainer} of the knowledge flow ${flow.id} is disabled or deleted`);
        continue;
      }
      if (flow.source.kind === 'rag') {
        notRead(flow.title, 'RAG 知识库按词或按向量查，不整份挂到版本知识上', `the knowledge flow ${flow.id} is a rag flow`);
        continue;
      }
      for (const ref of flow.source.kind === 'plain_text' ? flow.source.source_refs : [flow.source.snapshot_ref]) {
        const sha = parseSrcSha(ref);
        const read = sha === null ? null : await this.#original(maintainer, sha);
        if (sha === null || read === null || !read.ok) notRead(ref, '这份原件现在读不出', `the original ${ref} of the knowledge flow ${flow.id}: ${read !== null && !read.ok ? read.why : 'not a src reference'}`);
        else shown(read.name ?? flow.title, `src:${sha}`, read.bytes);
      }
    }
    return out;
  }

  /** Records an explicit manual-fallback-decision@1 claim when official docs are unavailable (15-2). */
  async recordFallbackDecision(caller: Principal, input: unknown): Promise<FallbackDecisionResult> {
    await this.#activeUser(caller);
    const parsed = ManualFallbackDecision.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw refuse('invalid_parameters', 'SUBMISSION_SCHEMA_VIOLATION', `manual-fallback-decision@1 结构不合法（${issue ? `${issue.path.join('/')} ${issue.message}` : '校验失败'}）`, '检查 product、target_build、checked_platforms 与 decision 后重试');
    }
    const decision = parsed.data;
    if (decision.decision === 'force_continue_with_declared_sources' && (!decision.mounted_sources || decision.mounted_sources.length === 0)) {
      throw refuse('invalid_parameters', 'SUBMISSION_SCHEMA_VIOLATION', '选择强行继续时，mounted_sources 里至少要挂一份研发 spec、版本库文件或上传的文档', '挂上至少一份补充来源后重试');
    }
    for (const src of decision.mounted_sources ?? []) {
      const sha = parseSrcSha(src.external_or_ref);
      if (sha !== null) {
        const read = await this.#original(caller, sha);
        if (!read.ok) throw await this.#unusableSource(caller, src.external_or_ref, sha, read);
      } else {
        const accepted = await this.#context.external.accepts(src.external_or_ref, { principal: caller, purpose: 'manual fallback supplement check' });
        if (!accepted) {
          throw refuse('not_found', 'SOURCE_ABSENT', `补充来源 ${cut(src.external_or_ref, 120)} 没有对得上的已连接的只读系统`, '检查补充来源的写法（系统:类型:路径），或改为上传文件');
        }
      }
    }
    // One decision per member, product and build: another member's choice is not read as this one's.
    const stored = await this.#context.store.putClaim(SCHEMAS.manualFallback, 'declared', decision, [
      { key: INDEX.manualFallback, value: `${caller.id}/${decision.product}/${decision.target_build}` },
    ]);
    return { record: stored.digest, decision };
  }

  /** Reads the latest manual-fallback-decision@1 the caller recorded for a product build, if any. */
  async latestFallbackDecision(caller: Principal, product: string, targetBuild: string): Promise<FallbackDecisionResult | null> {
    await this.#activeUser(caller);
    const rec = await this.#context.store.newest<unknown>({ key: INDEX.manualFallback, value: `${caller.id}/${product}/${targetBuild}`, kind: 'claim' });
    if (rec === null || rec.schema !== SCHEMAS.manualFallback) return null;
    const parsed = ManualFallbackDecision.safeParse(rec.body);
    return parsed.success ? { record: rec.digest, decision: parsed.data } : null;
  }
}

/** What the Hub tells the person whose accepted run did this, in words he reads. */
export function describeFlowOutcome(outcome: FlowManifestOutcome): string[] {
  switch (outcome.kind) {
    case 'definition': {
      const flow = outcome.flow;
      const lines = [`知识库“${flow.title}”（标识 ${flow.id}）已建好：来源是${flowKindLabel(flow.source.kind)}，维护人是你。`];
      lines.push(outcome.visibility === 'public' ? '管理员已把它设成通用：大家都读得到、问得到。' : '现在只有你自己读得到、问得到；设成通用要由管理员决定。');
      if (flow.visibility === 'public' && outcome.visibility !== 'public') lines.push('你在定义里写了通用，这只是申请：管理员设成通用以后，别人才读得到。');
      if (flow.source.kind === 'rag') lines.push('RAG 知识库要先有切片和向量：由你这一边（Circle 或机器人）切块、向量化，再用同一个工作流写进来；Hub 不调用任何模型，只验证每一段在原件里的位置和摘要。');
      if (flow.source.kind === 'mcp_platform' || flow.source.kind === 'external_kb') lines.push('内容不存进 Hub：每次用到时，按读的人自己的权限从来源读取。');
      if (flow.product_scope !== undefined) lines.push(`它挂在产品 ${flow.product_scope}${flow.version_line === undefined ? '' : `、版本线 ${flow.version_line}`}的知识上，只有你读这个版本的知识时才带着它；它是你自己设的补充来源，不是正式发布的手册。`);
      return lines;
    }
    case 'vectors':
      return [`已写入知识库 ${outcome.flow_id} 的 ${outcome.chunks} 段切片和向量（${outcome.embedding_model}，${outcome.dimensions} 维）：Hub 验证过每一段在原件里的位置和摘要，没有调用任何模型。`];
    case 'fallback': {
      const chosen = outcome.decision.decision;
      return [chosen === 'force_continue_with_declared_sources' ? '已记下你的选择：强行继续，用你挂上的补充来源，不是正式发布的手册。' : chosen === 'wait_for_docs' ? '已记下你的选择：等文档发布。' : '已记下：还没有选，等文档发布，还是强行继续，由你定。'];
    }
    case 'none':
      return ['这份清单不是知识库的定义、向量切片或选择，没有登记任何知识库。'];
  }
}
