// PostgreSQL store for Bot management settings/member enablements, encrypted session sync, sanitized session shares,
// encrypted member secrets, conversation modes/status, and idempotent interaction decisions (B02 R[3], D06, R1-R6).
import {
  BotApprovalModeSchema,
  BotConversationOriginSchema,
  BotConversationStatusSchema,
  BotDecisionActionSchema,
  BotEnabledScopeSchema,
  BotSessionSyncEntry,
  EncryptedBlob,
  MemberSecretEnvelope,
  SharedSessionSnapshot,
  type BotApprovalMode,
  type BotConversationOrigin,
  type BotConversationStatus,
  type BotDecisionAction,
  type BotEnabledScope,
} from '../../contracts/src/bot.ts';
import type { Principal, Transaction } from './api.ts';
import { canonicalize } from './canonical.ts';
import { normalizeTime, type Database, type Row } from './db.ts';
import { sha256Hex } from './digest.ts';
import { AccessError, ConflictError } from './errors.ts';
import { isAdmin } from './permissions.ts';

const USER_ID = /^usr_[0-9a-z]{26}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface BotSettingsRow {
  enabled_scope: BotEnabledScope;
  concurrency_limit: number;
  updated_by: string | null;
  updated_at: string;
}

export interface BotMemberEnablementRow {
  user_id: string;
  enabled: boolean;
  updated_by: string | null;
  updated_at: string;
}

/**
 * The member's answer to the question a conversation waits on, which the host has not taken yet. It is in what he reads for as long as
 * the question is, and it is gone with the question once the host has taken the answer (`answerTaken`).
 */
export interface BotPendingAnswer {
  interaction_id: string;
  decision: BotDecisionAction;
  decided_at: string;
  /** Always false: an answer the host took is no longer shown, the question it was for is gone. */
  delivered: false;
}

export interface BotConversationState {
  owner: string;
  conversation_id: string;
  mode: BotApprovalMode;
  status: BotConversationStatus;
  mindmaps: string[];
  /** The question the host reported it waits on, as it reported it. */
  pending_interaction: unknown | null;
  /** The member's answer to that question when one is on record: answered, and not yet delivered to the host. */
  pending_answer: BotPendingAnswer | null;
  queue_position: number | null;
  updated_at: string;
}

export interface BotInteractionDecision {
  owner: string;
  conversation_id: string;
  interaction_id: string;
  decision: BotDecisionAction;
  answers: Record<string, string | string[]> | null;
  decided_at: string;
}

/** What a write to the state of a conversation may name; a field left out keeps what is stored. */
export interface ConversationStateInput {
  conversation_id: string;
  mode?: BotApprovalMode;
  status?: BotConversationStatus;
  mindmaps?: string[];
  pending_interaction?: unknown | null;
  queue_position?: number | null;
}

export interface SessionListFilter {
  origin?: BotConversationOrigin;
  query?: string;
  from?: string;
  to?: string;
  mindmap_tag?: string;
  limit?: number;
}

/**
 * The id the host gave the question a conversation waits on. The host's document has no registered shape (it is what the host reported,
 * kept as it came); it names its id `interactionId`, `interaction_id` or `id`. A document that names none the Hub can use has no id here,
 * and then the Hub cannot tell which question it is.
 */
export function interactionIdOf(pending: unknown): string | null {
  if (pending === null || typeof pending !== 'object' || Array.isArray(pending)) return null;
  const document = pending as Record<string, unknown>;
  for (const key of ['interactionId', 'interaction_id', 'id']) {
    const value = document[key];
    if (typeof value === 'string' && value.length >= 1 && value.length <= 128) return value;
  }
  return null;
}

export class PgBotStore {
  readonly #db: Database;
  readonly #now: () => Date;

  constructor(db: Database, now: () => Date) {
    this.#db = db;
    this.#now = now;
  }

  async #requireActiveAdmin(by: Principal): Promise<void> {
    if (!by || typeof by.id !== 'string' || !USER_ID.test(by.id)) {
      throw new AccessError('操作人不是有效的 Hub 账号');
    }
    const row = (await this.#db.query('SELECT id, role, disabled, deleted_at FROM users WHERE id = $1', [by.id])).rows[0];
    if (!row || row.disabled === true || row.deleted_at !== null || !isAdmin({ role: String(row.role) as Principal['role'] })) {
      throw new AccessError('只有启用中的管理员可以管理机器人权限设置');
    }
  }

  async #requireActiveMember(userId: string): Promise<void> {
    if (typeof userId !== 'string' || !USER_ID.test(userId)) {
      throw new ConflictError('成员编号格式不对');
    }
    const row = (await this.#db.query('SELECT id, deleted_at FROM users WHERE id = $1', [userId])).rows[0];
    if (!row || row.deleted_at !== null) {
      throw new ConflictError('没有这个成员');
    }
  }

  async getSettings(): Promise<BotSettingsRow> {
    const row = (await this.#db.query('SELECT enabled_scope, concurrency_limit, updated_by, updated_at FROM bot_settings WHERE id = 1')).rows[0];
    if (!row) {
      return {
        enabled_scope: 'all',
        concurrency_limit: 4,
        updated_by: null,
        updated_at: this.#now().toISOString(),
      };
    }
    return {
      enabled_scope: BotEnabledScopeSchema.parse(row.enabled_scope),
      concurrency_limit: Number(row.concurrency_limit),
      updated_by: row.updated_by === null || row.updated_by === undefined ? null : String(row.updated_by),
      updated_at: normalizeTime(row.updated_at as string | Date, 'updated_at'),
    };
  }

  async setScope(by: Principal, scope: BotEnabledScope): Promise<BotSettingsRow> {
    const validatedScope = BotEnabledScopeSchema.parse(scope);
    await this.#requireActiveAdmin(by);
    const at = this.#now().toISOString();
    const row = (
      await this.#db.query(
        `INSERT INTO bot_settings (id, enabled_scope, concurrency_limit, updated_by, updated_at)
         VALUES (1, $1, 4, $2, $3)
         ON CONFLICT (id) DO UPDATE SET enabled_scope = EXCLUDED.enabled_scope, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
         RETURNING enabled_scope, concurrency_limit, updated_by, updated_at`,
        [validatedScope, by.id, at],
      )
    ).rows[0];
    return {
      enabled_scope: BotEnabledScopeSchema.parse(row.enabled_scope),
      concurrency_limit: Number(row.concurrency_limit),
      updated_by: row.updated_by === null ? null : String(row.updated_by),
      updated_at: normalizeTime(row.updated_at as string | Date, 'updated_at'),
    };
  }

  async setConcurrencyLimit(by: Principal, limit: number): Promise<BotSettingsRow> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 64) {
      throw new TypeError('concurrency_limit must be an integer between 1 and 64');
    }
    await this.#requireActiveAdmin(by);
    const at = this.#now().toISOString();
    const row = (
      await this.#db.query(
        `INSERT INTO bot_settings (id, enabled_scope, concurrency_limit, updated_by, updated_at)
         VALUES (1, 'all', $1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET concurrency_limit = EXCLUDED.concurrency_limit, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
         RETURNING enabled_scope, concurrency_limit, updated_by, updated_at`,
        [limit, by.id, at],
      )
    ).rows[0];
    return {
      enabled_scope: BotEnabledScopeSchema.parse(row.enabled_scope),
      concurrency_limit: Number(row.concurrency_limit),
      updated_by: row.updated_by === null ? null : String(row.updated_by),
      updated_at: normalizeTime(row.updated_at as string | Date, 'updated_at'),
    };
  }

  async setMemberEnabled(by: Principal, userId: string, enabled: boolean): Promise<BotMemberEnablementRow> {
    if (typeof enabled !== 'boolean') throw new TypeError('enabled must be a boolean');
    await this.#requireActiveAdmin(by);
    await this.#requireActiveMember(userId);
    const at = this.#now().toISOString();
    const row = (
      await this.#db.query(
        `INSERT INTO bot_member_enablements (user_id, enabled, updated_by, updated_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
         RETURNING user_id, enabled, updated_by, updated_at`,
        [userId, enabled, by.id, at],
      )
    ).rows[0];
    return {
      user_id: String(row.user_id),
      enabled: Boolean(row.enabled),
      updated_by: row.updated_by === null ? null : String(row.updated_by),
      updated_at: normalizeTime(row.updated_at as string | Date, 'updated_at'),
    };
  }

  async listMemberEnablements(): Promise<BotMemberEnablementRow[]> {
    const res = await this.#db.query(
      'SELECT e.user_id, e.enabled, e.updated_by, e.updated_at FROM bot_member_enablements e JOIN users u ON u.id = e.user_id WHERE u.deleted_at IS NULL ORDER BY e.user_id',
    );
    return res.rows.map((row) => ({
      user_id: String(row.user_id),
      enabled: Boolean(row.enabled),
      updated_by: row.updated_by === null ? null : String(row.updated_by),
      updated_at: normalizeTime(row.updated_at as string | Date, 'updated_at'),
    }));
  }

  async isMemberEnabled(userId: string): Promise<boolean> {
    if (!USER_ID.test(userId)) return false;
    const settings = await this.getSettings();
    const row = (
      await this.#db.query<{ enabled: boolean }>(
        'SELECT enabled FROM bot_member_enablements WHERE user_id = $1',
        [userId],
      )
    ).rows[0];
    if (settings.enabled_scope === 'all') return row ? Boolean(row.enabled) : true;
    return row ? Boolean(row.enabled) : false;
  }

  async enabledUsers(): Promise<string[]> {
    const settings = await this.getSettings();
    const users = await this.#db.query<{ id: string }>(
      'SELECT id FROM users WHERE deleted_at IS NULL AND NOT disabled ORDER BY id',
    );
    const explicit = new Map((await this.listMemberEnablements()).map((row) => [row.user_id, row.enabled]));
    return users.rows
      .map((u) => String(u.id))
      .filter((id) => (settings.enabled_scope === 'all' ? explicit.get(id) !== false : explicit.get(id) === true));
  }

  // ---------------------------------------------------------------- encrypted sessions (18-1, 18-2)

  async putSession(
    owner: string,
    raw: BotSessionSyncEntry,
  ): Promise<{ session_id: string; seq: number; updated_at: string; created: boolean }> {
    await this.#requireActiveMember(owner);
    const entry = BotSessionSyncEntry.parse(raw);
    const serializedEnvelope = JSON.stringify(entry.ciphertextEnvelope);
    return this.#db.transaction(async (tx) => {
      const existing = (
        await this.#db.query<{ seq: string | number; envelope: string }>(
          'SELECT seq, envelope FROM bot_encrypted_sessions WHERE owner = $1 AND session_id = $2 FOR UPDATE',
          [owner, entry.sessionId],
          tx,
        )
      ).rows[0];
      if (existing) {
        const currentSeq = Number(existing.seq);
        if (entry.seq < currentSeq) {
          throw new ConflictError('同步序号低于服务端已有记录，请先拉取最新会话后再合并');
        }
        if (entry.seq === currentSeq && sha256Hex(existing.envelope) !== sha256Hex(serializedEnvelope)) {
          throw new ConflictError('相同同步序号的加密会话密文不一致');
        }
      }
      await this.#db.query(
        `INSERT INTO bot_encrypted_sessions
           (owner, session_id, seq, origin, origin_device_label, blind_mindmap_tags, started_at, updated_at, envelope)
         VALUES ($1, $2, $3, $4, $5, $6::text[], $7, $8, $9)
         ON CONFLICT (owner, session_id) DO UPDATE SET
           seq = EXCLUDED.seq,
           origin = EXCLUDED.origin,
           origin_device_label = EXCLUDED.origin_device_label,
           blind_mindmap_tags = EXCLUDED.blind_mindmap_tags,
           started_at = EXCLUDED.started_at,
           updated_at = EXCLUDED.updated_at,
           envelope = EXCLUDED.envelope`,
        [
          owner,
          entry.sessionId,
          entry.seq,
          entry.origin,
          entry.originDeviceLabel,
          entry.blindMindmapTags,
          entry.startedAt,
          entry.updatedAt,
          serializedEnvelope,
        ],
        tx,
      );
      return {
        session_id: entry.sessionId,
        seq: entry.seq,
        updated_at: entry.updatedAt,
        created: !existing,
      };
    });
  }

  async listSessions(owner: string, filter: SessionListFilter = {}): Promise<BotSessionSyncEntry[]> {
    if (!USER_ID.test(owner)) return [];
    const clauses = ['owner = $1'];
    const params: unknown[] = [owner];
    if (filter.origin !== undefined) {
      params.push(BotConversationOriginSchema.parse(filter.origin));
      clauses.push(`origin = $${params.length}`);
    }
    if (filter.from !== undefined) {
      params.push(filter.from);
      clauses.push(`updated_at >= $${params.length}`);
    }
    if (filter.to !== undefined) {
      params.push(filter.to);
      clauses.push(`updated_at <= $${params.length}`);
    }
    if (filter.mindmap_tag !== undefined && filter.mindmap_tag.length > 0) {
      params.push(filter.mindmap_tag);
      clauses.push(`$${params.length} = ANY(blind_mindmap_tags)`);
    }
    if (filter.query !== undefined && filter.query.trim().length > 0) {
      params.push(`%${filter.query.trim()}%`);
      clauses.push(`(session_id ILIKE $${params.length} OR origin_device_label ILIKE $${params.length})`);
    }
    const limit = Math.min(Math.max(1, filter.limit ?? 50), 200);
    params.push(limit);
    const res = await this.#db.query(
      `SELECT session_id, seq, origin, origin_device_label, blind_mindmap_tags, started_at, updated_at, envelope
       FROM bot_encrypted_sessions
       WHERE ${clauses.join(' AND ')}
       ORDER BY updated_at DESC, session_id DESC
       LIMIT $${params.length}`,
      params,
    );
    return res.rows.map((row) =>
      BotSessionSyncEntry.parse({
        schema: 'bot-session-sync@1',
        sessionId: String(row.session_id),
        seq: Number(row.seq),
        origin: row.origin,
        originDeviceLabel: String(row.origin_device_label ?? ''),
        blindMindmapTags: Array.isArray(row.blind_mindmap_tags) ? row.blind_mindmap_tags.map(String) : [],
        startedAt: normalizeTime(row.started_at as string | Date, 'started_at'),
        updatedAt: normalizeTime(row.updated_at as string | Date, 'updated_at'),
        ciphertextEnvelope: EncryptedBlob.parse(JSON.parse(String(row.envelope))),
      }),
    );
  }

  async getSession(owner: string, sessionId: string): Promise<BotSessionSyncEntry | null> {
    if (!USER_ID.test(owner)) return null;
    const row = (
      await this.#db.query(
        'SELECT session_id, seq, origin, origin_device_label, blind_mindmap_tags, started_at, updated_at, envelope FROM bot_encrypted_sessions WHERE owner = $1 AND session_id = $2',
        [owner, sessionId],
      )
    ).rows[0];
    if (!row) return null;
    return BotSessionSyncEntry.parse({
      schema: 'bot-session-sync@1',
      sessionId: String(row.session_id),
      seq: Number(row.seq),
      origin: row.origin,
      originDeviceLabel: String(row.origin_device_label ?? ''),
      blindMindmapTags: Array.isArray(row.blind_mindmap_tags) ? row.blind_mindmap_tags.map(String) : [],
      startedAt: normalizeTime(row.started_at as string | Date, 'started_at'),
      updatedAt: normalizeTime(row.updated_at as string | Date, 'updated_at'),
      ciphertextEnvelope: EncryptedBlob.parse(JSON.parse(String(row.envelope))),
    });
  }

  async deleteSession(owner: string, sessionId: string): Promise<boolean> {
    if (!USER_ID.test(owner)) return false;
    const res = await this.#db.query(
      'DELETE FROM bot_encrypted_sessions WHERE owner = $1 AND session_id = $2',
      [owner, sessionId],
    );
    return (res.rowCount ?? 0) > 0;
  }

  // ---------------------------------------------------------------- sanitized session shares (18-1, 18-2)

  async createShare(owner: string, raw: SharedSessionSnapshot): Promise<SharedSessionSnapshot> {
    await this.#requireActiveMember(owner);
    const snapshot = SharedSessionSnapshot.parse({ ...raw, owner });
    if (snapshot.audience === 'user') {
      if (!snapshot.recipient) throw new ConflictError('成员分享必须指定接收成员');
      await this.#requireActiveMember(snapshot.recipient);
    }
    const serialized = canonicalize(snapshot);
    return this.#db.transaction(async (tx) => {
      const existing = (
        await this.#db.query<{ owner: string; snapshot: string }>(
          'SELECT owner, snapshot FROM bot_shared_sessions WHERE share_id = $1 FOR UPDATE',
          [snapshot.shareId],
          tx,
        )
      ).rows[0];
      if (existing) {
        if (String(existing.owner) === owner && String(existing.snapshot) === serialized) {
          return SharedSessionSnapshot.parse(JSON.parse(String(existing.snapshot)));
        }
        throw new ConflictError('分享记录编号已存在且内容不一致');
      }
      await this.#db.query(
        `INSERT INTO bot_shared_sessions
           (share_id, owner, source_session_id, audience, recipient, mindmap_id, title, snapshot, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          snapshot.shareId,
          owner,
          snapshot.sourceSessionId,
          snapshot.audience,
          snapshot.recipient ?? null,
          snapshot.mindmapId ?? null,
          snapshot.title,
          serialized,
          snapshot.createdAt,
        ],
        tx,
      );
      return snapshot;
    });
  }

  async listSharesFor(viewerId: string): Promise<SharedSessionSnapshot[]> {
    if (!USER_ID.test(viewerId)) return [];
    const res = await this.#db.query(
      `SELECT snapshot FROM bot_shared_sessions
       WHERE revoked_at IS NULL AND (owner = $1 OR audience = 'team' OR (audience = 'user' AND recipient = $1))
       ORDER BY created_at DESC, share_id DESC
       LIMIT 200`,
      [viewerId],
    );
    return res.rows.map((row) => SharedSessionSnapshot.parse(JSON.parse(String(row.snapshot))));
  }

  async getShare(viewerId: string, shareId: string): Promise<SharedSessionSnapshot | null> {
    if (!USER_ID.test(viewerId)) return null;
    const row = (
      await this.#db.query<{ snapshot: string }>(
        `SELECT snapshot FROM bot_shared_sessions
         WHERE share_id = $1 AND revoked_at IS NULL AND (owner = $2 OR audience = 'team' OR (audience = 'user' AND recipient = $2))`,
        [shareId, viewerId],
      )
    ).rows[0];
    return row ? SharedSessionSnapshot.parse(JSON.parse(String(row.snapshot))) : null;
  }

  async revokeShare(owner: string, shareId: string): Promise<boolean> {
    if (!USER_ID.test(owner)) return false;
    const res = await this.#db.query(
      'UPDATE bot_shared_sessions SET revoked_at = $3 WHERE share_id = $1 AND owner = $2 AND revoked_at IS NULL',
      [shareId, owner, this.#now().toISOString()],
    );
    return (res.rowCount ?? 0) > 0;
  }

  // ---------------------------------------------------------------- encrypted member local secrets (17-4)

  async putSecret(owner: string, raw: MemberSecretEnvelope): Promise<{ name: string; updated_at: string }> {
    await this.#requireActiveMember(owner);
    const entry = MemberSecretEnvelope.parse(raw);
    const serialized = JSON.stringify(entry.envelope);
    await this.#db.query(
      `INSERT INTO bot_member_secrets (owner, name, envelope, updated_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (owner, name) DO UPDATE SET envelope = EXCLUDED.envelope, updated_at = EXCLUDED.updated_at`,
      [owner, entry.name, serialized, entry.updatedAt],
    );
    return { name: entry.name, updated_at: entry.updatedAt };
  }

  async listSecrets(owner: string): Promise<MemberSecretEnvelope[]> {
    if (!USER_ID.test(owner)) return [];
    const res = await this.#db.query(
      'SELECT name, envelope, updated_at FROM bot_member_secrets WHERE owner = $1 ORDER BY name',
      [owner],
    );
    return res.rows.map((row) =>
      MemberSecretEnvelope.parse({
        schema: 'bot-member-secret@1',
        name: String(row.name),
        updatedAt: normalizeTime(row.updated_at as string | Date, 'updated_at'),
        envelope: EncryptedBlob.parse(JSON.parse(String(row.envelope))),
      }),
    );
  }

  async deleteSecret(owner: string, name: string): Promise<boolean> {
    if (!USER_ID.test(owner)) return false;
    const res = await this.#db.query('DELETE FROM bot_member_secrets WHERE owner = $1 AND name = $2', [owner, name]);
    return (res.rowCount ?? 0) > 0;
  }

  // ---------------------------------------------------------------- conversation states & decisions (17-1, 17-3, 19-2)

  async getConversationState(owner: string, conversationId: string): Promise<BotConversationState | null> {
    if (!USER_ID.test(owner) || !UUID_RE.test(conversationId)) return null;
    const row = (
      await this.#db.query(
        'SELECT owner, conversation_id, mode, status, mindmaps, pending_interaction, queue_position, updated_at FROM bot_conversation_states WHERE owner = $1 AND conversation_id = $2',
        [owner, conversationId],
      )
    ).rows[0];
    return row ? (await this.#withAnswers(owner, [row]))[0]! : null;
  }

  async listConversationStates(owner: string): Promise<BotConversationState[]> {
    if (!USER_ID.test(owner)) return [];
    const res = await this.#db.query(
      'SELECT owner, conversation_id, mode, status, mindmaps, pending_interaction, queue_position, updated_at FROM bot_conversation_states WHERE owner = $1 ORDER BY updated_at DESC LIMIT 200',
      [owner],
    );
    return this.#withAnswers(owner, res.rows);
  }

  /**
   * The approval mode to tell the host with a message that names no conversation, such as one that comes through the chat platform. The host
   * puts it in the member's current conversation and the Hub does not see which that is, so it goes by the one he last worked in (the one
   * the host last reported on, or he last set something on) and lets that guess never weaken what he set: the mode of that conversation
   * when it is manual, or when none of his conversations is on manual; and nothing (null) when it is auto but another of his is on manual,
   * because then the Hub cannot tell which of them the host will use, and the host works with the mode it has. Null too when the Hub keeps
   * no conversation of his.
   */
  async modeOfCurrentConversation(owner: string): Promise<BotApprovalMode | null> {
    if (!USER_ID.test(owner)) return null;
    const row = (
      await this.#db.query<{ latest: string | null; any_manual: boolean }>(
        `SELECT
           (SELECT mode FROM bot_conversation_states WHERE owner = $1 ORDER BY updated_at DESC, conversation_id DESC LIMIT 1) AS latest,
           EXISTS (SELECT 1 FROM bot_conversation_states WHERE owner = $1 AND mode = 'manual') AS any_manual`,
        [owner],
      )
    ).rows[0];
    if (!row || row.latest === null || row.latest === undefined) return null;
    const latest = BotApprovalModeSchema.parse(row.latest);
    return latest === 'manual' || row.any_manual !== true ? latest : null;
  }

  /**
   * The conversations of this member an interaction id can belong to: where a question with that id waits, and where an answer to it is on
   * record. Once each, in order; empty when the Hub knows nothing of the id for him, and more than one when the id is in more than one.
   */
  async conversationsOfInteraction(owner: string, interactionId: string): Promise<string[]> {
    if (!USER_ID.test(owner) || interactionId.length < 1 || interactionId.length > 128) return [];
    const waiting = (
      await this.#db.query('SELECT conversation_id, pending_interaction FROM bot_conversation_states WHERE owner = $1 AND pending_interaction IS NOT NULL', [owner])
    ).rows;
    const answered = (
      await this.#db.query('SELECT conversation_id FROM bot_interaction_decisions WHERE owner = $1 AND interaction_id = $2', [owner, interactionId])
    ).rows;
    const found = new Set<string>();
    for (const row of waiting) if (interactionIdOf(row.pending_interaction) === interactionId) found.add(String(row.conversation_id).toLowerCase());
    for (const row of answered) found.add(String(row.conversation_id).toLowerCase());
    return [...found].sort();
  }

  /**
   * The answers the member has on record to these questions (a conversation and the id of the question that waits in it), keyed by the
   * conversation in lower case: one question waits in a conversation, so the conversation names the answer. What is asked about is a
   * question that still waits, so an answer found here is one the host has not taken.
   */
  async answersTo(
    owner: string,
    asked: ReadonlyArray<{ conversation_id: string; interaction_id: string }>,
    tx?: Transaction,
  ): Promise<Map<string, BotPendingAnswer>> {
    const wanted = asked.filter((item) => UUID_RE.test(item.conversation_id)).map((item) => ({ conversation: item.conversation_id.toLowerCase(), interaction: item.interaction_id }));
    if (!USER_ID.test(owner) || wanted.length === 0) return new Map();
    const res = await this.#db.query(
      `SELECT conversation_id, interaction_id, decision, decided_at FROM bot_interaction_decisions
        WHERE owner = $1 AND conversation_id = ANY($2::uuid[]) AND interaction_id = ANY($3::text[])`,
      [owner, [...new Set(wanted.map((item) => item.conversation))], [...new Set(wanted.map((item) => item.interaction))]],
      tx,
    );
    const pairs = new Set(wanted.map((item) => item.conversation + '|' + item.interaction));
    const found = new Map<string, BotPendingAnswer>();
    for (const row of res.rows) {
      const conversation = String(row.conversation_id).toLowerCase();
      const interaction = String(row.interaction_id);
      if (!pairs.has(conversation + '|' + interaction)) continue;
      found.set(conversation, {
        interaction_id: interaction,
        decision: BotDecisionActionSchema.parse(row.decision),
        decided_at: normalizeTime(row.decided_at as string | Date, 'decided_at'),
        delivered: false,
      });
    }
    return found;
  }

  /** The states of rows read from bot_conversation_states, each with the member's answer to the question it waits on when one is on record. */
  async #withAnswers(owner: string, rows: readonly Row[], tx?: Transaction): Promise<BotConversationState[]> {
    const states = rows.map(mapConversationRow);
    const asked: Array<{ conversation_id: string; interaction_id: string }> = [];
    for (const state of states) {
      const interaction = interactionIdOf(state.pending_interaction);
      if (interaction !== null) asked.push({ conversation_id: state.conversation_id, interaction_id: interaction });
    }
    if (asked.length === 0) return states;
    const answers = await this.answersTo(owner, asked, tx);
    return states.map((state) => ({ ...state, pending_answer: answers.get(state.conversation_id.toLowerCase()) ?? null }));
  }

  /** The modes the Hub keeps for these conversations of one member; a conversation it keeps no row for is not in the map. Keys are lower case. */
  async conversationModes(owner: string, conversationIds: readonly string[]): Promise<Map<string, BotApprovalMode>> {
    const ids = [...new Set(conversationIds.filter((id) => UUID_RE.test(id)).map((id) => id.toLowerCase()))];
    if (!USER_ID.test(owner) || ids.length === 0) return new Map();
    const res = await this.#db.query(
      'SELECT conversation_id, mode FROM bot_conversation_states WHERE owner = $1 AND conversation_id = ANY($2::uuid[])',
      [owner, ids],
    );
    return new Map(res.rows.map((row) => [String(row.conversation_id).toLowerCase(), BotApprovalModeSchema.parse(row.mode)]));
  }

  /**
   * The approval mode the member set for a conversation, which the Hub keeps. One statement that touches only the mode (a first write
   * creates the row with the other fields at their defaults), so it cannot undo what the host reported at the same moment.
   */
  async setConversationMode(owner: string, conversationId: string, mode: BotApprovalMode): Promise<BotConversationState> {
    await this.#requireActiveMember(owner);
    if (!UUID_RE.test(conversationId)) throw new TypeError('invalid conversation uuid');
    const row = (
      await this.#db.query(
        `INSERT INTO bot_conversation_states (owner, conversation_id, mode, updated_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (owner, conversation_id) DO UPDATE SET mode = EXCLUDED.mode, updated_at = EXCLUDED.updated_at
         RETURNING owner, conversation_id, mode, status, mindmaps, pending_interaction, queue_position, updated_at`,
        [owner, conversationId, BotApprovalModeSchema.parse(mode), this.#now().toISOString()],
      )
    ).rows[0];
    return (await this.#withAnswers(owner, [row]))[0]!;
  }

  /**
   * What the bot host reported about a conversation: where it stands, its place in the queue and what it waits on. The approval mode
   * is the member's setting and belongs to the Hub, so a report never changes the mode of a conversation the Hub has a row for (the
   * host says its own default after it was away or restarted); a conversation the Hub has not seen yet starts with the mode the host
   * reports, or auto.
   */
  async recordHostState(owner: string, input: ConversationStateInput): Promise<BotConversationState> {
    return this.#writeConversationState(owner, input, true);
  }

  /** Writes a conversation's state as given, mode included; what the member sets goes through setConversationMode. */
  async upsertConversationState(owner: string, input: ConversationStateInput): Promise<BotConversationState> {
    return this.#writeConversationState(owner, input, false);
  }

  async #writeConversationState(owner: string, input: ConversationStateInput, keepMode: boolean): Promise<BotConversationState> {
    await this.#requireActiveMember(owner);
    if (!UUID_RE.test(input.conversation_id)) throw new TypeError('invalid conversation uuid');
    const at = this.#now().toISOString();
    return this.#db.transaction(async (tx) => {
      const prior = (
        await this.#db.query(
          'SELECT owner, conversation_id, mode, status, mindmaps, pending_interaction, queue_position, updated_at FROM bot_conversation_states WHERE owner = $1 AND conversation_id = $2 FOR UPDATE',
          [owner, input.conversation_id],
          tx,
        )
      ).rows[0];
      const existing = prior ? mapConversationRow(prior) : null;
      const mode = keepMode && existing !== null ? existing.mode : input.mode !== undefined ? BotApprovalModeSchema.parse(input.mode) : existing?.mode ?? 'auto';
      const status =
        input.status !== undefined ? BotConversationStatusSchema.parse(input.status) : existing?.status ?? 'idle';
      const mindmaps = input.mindmaps !== undefined ? [...new Set(input.mindmaps)] : existing?.mindmaps ?? [];
      const pending =
        input.pending_interaction === undefined ? existing?.pending_interaction ?? null : input.pending_interaction;
      const queuePosition =
        input.queue_position === undefined ? existing?.queue_position ?? null : input.queue_position;
      const row = (
        await this.#db.query(
          `INSERT INTO bot_conversation_states
             (owner, conversation_id, mode, status, mindmaps, pending_interaction, queue_position, updated_at)
           VALUES ($1, $2, $3, $4, $5::text[], $6::jsonb, $7, $8)
           ON CONFLICT (owner, conversation_id) DO UPDATE SET
             mode = ${keepMode ? 'bot_conversation_states.mode' : 'EXCLUDED.mode'},
             status = EXCLUDED.status,
             mindmaps = EXCLUDED.mindmaps,
             pending_interaction = EXCLUDED.pending_interaction,
             queue_position = EXCLUDED.queue_position,
             updated_at = EXCLUDED.updated_at
           RETURNING owner, conversation_id, mode, status, mindmaps, pending_interaction, queue_position, updated_at`,
          [
            owner,
            input.conversation_id,
            mode,
            status,
            mindmaps,
            pending === null ? null : JSON.stringify(pending),
            queuePosition,
            at,
          ],
          tx,
        )
      ).rows[0];
      return (await this.#withAnswers(owner, [row], tx))[0]!;
    });
  }

  /**
   * A decision is written once: the first answer to an interaction is the answer, and nothing rewrites or removes it afterwards (the
   * runtime role has no UPDATE on bot_interaction_decisions, so there is no row lock either). The first answer is claimed by an
   * insert that cannot be duplicated, and what is stored is then read back: the same answer again is a `duplicate`, a different one a
   * `conflict` that changes nothing. Two answers arriving together are decided by which insert the database lets through.
   *
   * Recording an answer does not take the question away: the host has not got the answer yet, and the question goes on waiting for him
   * (with the answer shown beside it, `pending_answer`) until the host has taken it (`answerTaken`).
   */
  async recordDecision(
    owner: string,
    input: {
      conversation_id: string;
      interaction_id: string;
      decision: BotDecisionAction;
      answers?: Record<string, string | string[]> | null;
    },
  ): Promise<{ status: 'recorded' | 'duplicate' | 'conflict'; row: BotInteractionDecision }> {
    await this.#requireActiveMember(owner);
    if (!UUID_RE.test(input.conversation_id)) throw new TypeError('invalid conversation uuid');
    const decision = BotDecisionActionSchema.parse(input.decision);
    const answers = input.answers ?? null;
    const at = this.#now().toISOString();
    return this.#db.transaction(async (tx) => {
      const claimed = (
        await this.#db.query(
          `INSERT INTO bot_interaction_decisions (owner, conversation_id, interaction_id, decision, answers, decided_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6)
           ON CONFLICT (owner, conversation_id, interaction_id) DO NOTHING
           RETURNING owner, conversation_id, interaction_id, decision, answers, decided_at`,
          [
            owner,
            input.conversation_id,
            input.interaction_id,
            decision,
            answers === null ? null : JSON.stringify(answers),
            at,
          ],
          tx,
        )
      ).rows[0];
      if (claimed) return { status: 'recorded', row: mapDecisionRow(claimed) };
      const stored = (
        await this.#db.query(
          'SELECT owner, conversation_id, interaction_id, decision, answers, decided_at FROM bot_interaction_decisions WHERE owner = $1 AND conversation_id = $2 AND interaction_id = $3',
          [owner, input.conversation_id, input.interaction_id],
          tx,
        )
      ).rows[0];
      // The insert found the answer of someone who got there first; it can only be gone again when the member was deleted meanwhile.
      if (!stored) throw new ConflictError('这个决定记录刚被删除，请重新提交');
      const mapped = mapDecisionRow(stored);
      const same = mapped.decision === decision && canonicalize(mapped.answers ?? null) === canonicalize(answers ?? null);
      return { status: same ? 'duplicate' : 'conflict', row: mapped };
    });
  }

  /**
   * The host has taken the member's answer to a question: the question no longer waits, and it leaves what he reads. Only the question
   * the answer is for goes: when the question the Hub keeps for the conversation is another one (a newer question the host asked since),
   * it stays; when the Hub cannot tell which question it keeps (the host's document names no id), it goes, as it did before the answer
   * was kept, because the host has just had an answer to the question of this conversation. And only when the answer is on record: a
   * question is not dropped for an answer nobody gave. True when a question was removed.
   */
  async answerTaken(owner: string, input: { conversation_id: string; interaction_id: string }): Promise<boolean> {
    if (!USER_ID.test(owner) || !UUID_RE.test(input.conversation_id)) return false;
    const at = this.#now().toISOString();
    return this.#db.transaction(async (tx) => {
      const waiting = (
        await this.#db.query(
          'SELECT pending_interaction FROM bot_conversation_states WHERE owner = $1 AND conversation_id = $2 FOR UPDATE',
          [owner, input.conversation_id],
          tx,
        )
      ).rows[0];
      if (!waiting || waiting.pending_interaction === null || waiting.pending_interaction === undefined) return false;
      const waitsOn = interactionIdOf(waiting.pending_interaction);
      if (waitsOn !== null && waitsOn !== input.interaction_id) return false;
      const answered = (
        await this.#db.query(
          'SELECT 1 AS found FROM bot_interaction_decisions WHERE owner = $1 AND conversation_id = $2 AND interaction_id = $3',
          [owner, input.conversation_id, input.interaction_id],
          tx,
        )
      ).rows[0];
      if (!answered) return false;
      await this.#db.query(
        'UPDATE bot_conversation_states SET pending_interaction = NULL, updated_at = $3 WHERE owner = $1 AND conversation_id = $2',
        [owner, input.conversation_id, at],
        tx,
      );
      return true;
    });
  }
}

function mapConversationRow(row: Record<string, unknown>): BotConversationState {
  return {
    owner: String(row.owner),
    conversation_id: String(row.conversation_id),
    mode: BotApprovalModeSchema.parse(row.mode),
    status: BotConversationStatusSchema.parse(row.status),
    mindmaps: Array.isArray(row.mindmaps) ? row.mindmaps.map(String) : [],
    pending_interaction: row.pending_interaction ?? null,
    // Filled in where the answers are read (#withAnswers): a row alone does not say whether the member has answered its question
    pending_answer: null,
    queue_position: row.queue_position === null || row.queue_position === undefined ? null : Number(row.queue_position),
    updated_at: normalizeTime(row.updated_at as string | Date, 'updated_at'),
  };
}

function mapDecisionRow(row: Record<string, unknown>): BotInteractionDecision {
  return {
    owner: String(row.owner),
    conversation_id: String(row.conversation_id),
    interaction_id: String(row.interaction_id),
    decision: BotDecisionActionSchema.parse(row.decision),
    answers: (row.answers as Record<string, string | string[]> | null | undefined) ?? null,
    decided_at: normalizeTime(row.decided_at as string | Date, 'decided_at'),
  };
}
