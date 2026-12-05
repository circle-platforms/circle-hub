import { isAdmin } from './permissions.ts';
import {retireReadScope} from './read-scope.ts';
// Users and long-lived revocable tokens (R01; adapted from the earlier hashed-token auth). A token is 32 random bytes shown
// once; only its SHA-256 is stored. Every change to a user is recorded as an append-only snapshot in user_history.
// The MCP standard authorization (decision 125) adds the clients that registered themselves; a token issued through the
// authorization names its client.
// Model 38 (R01 R[12], decision 136 ⑫): every issuance and revocation also appends a token_issuance record in the
// same transaction as the row change (token-issuance.ts); the rows remain the working state and the earlier history.
import { createHmac, randomBytes } from 'node:crypto';
import { MemberExternalIdentityAudit } from '../../contracts/src/resources.ts';
import { TokenActionSchema, isPermissionRole, isTokenScope, labelOf } from '../../contracts/generated/vocabulary.ts';
import type { PermissionRole, TokenScope } from '../../contracts/generated/vocabulary.ts';
import type { IssuedToken, OAuthClient, PasswordCheck, PasswordVerifyResult, Principal, Principals, RecordStore, TokenInfo, User, UserChange, Transaction } from './api.ts';
import { iso, isoOrNull } from './db.ts';
import type { Database, PgTransaction, Row } from './db.ts';
import { sha256Hex } from './digest.ts';
import { AccessError, ConflictError, IntegrityError, LimitError } from './errors.ts';
import { newId } from './ids.ts';
import { hashPassword, initialPassword, matchesPassword, passwordPolicyProblem } from './password.ts';
import { requestPermissions } from './request-permissions.ts';
import { createRecordStore } from './store.ts';
import { FULL_NAME_MAX, fullNameOf } from './full-name.ts';
import { appendTokenIssuance } from './token-issuance.ts';

const ADMIN: PermissionRole = 'admin';
const USER: PermissionRole = 'user';
/** Serializes every change to the set of active admins, and the first-admin bootstrap. */
const ADMIN_SET_LOCK = 7_301_562_002;
/** Serializes client registrations, so their rate bound holds under concurrency. */
const CLIENT_LOCK = 7_301_562_003;
const BEARER = /^Bearer[ \t]+([A-Za-z0-9_-]{43})[ \t]*$/i;
const USER_ID = /^usr_[0-9a-z]{26}$/;
const TOKEN_ID = /^tok_[0-9a-z]{26}$/;
const NAME = /^[^\s\p{Cc}](?:[^\p{Cc}]{0,98}[^\s\p{Cc}])?$/u;
/** last_used_at is refreshed at most once a minute per token. */
const LAST_USED_STEP_MS = 60_000;
/** A console session token lives twelve hours. */
const CONSOLE_SESSION_MS = 12 * 60 * 60 * 1000;
/** The token a start_run answer hands the model (R01 R[16]): the member's own rights, for twelve hours. */
export const MODEL_TOKEN_LABEL = '发给模型的短期令牌';
export const MODEL_TOKEN_MS = 12 * 60 * 60 * 1000;
/**
 * Which row of tokens is one handed to the model: the one token that ends by itself besides a console session, with this label
 * (issueModelToken makes it; no other path gives a token a label and an end together). The label is a constant, never input.
 */
const IS_MODEL_TOKEN = `(label = '${MODEL_TOKEN_LABEL}' AND expires_at IS NOT NULL AND NOT console_session)`;
/** Bound of the private record store used when no shared store is given; a token_issuance body is a few hundred bytes. */
const TOKEN_RECORD_BYTES = 64 * 1024;
const ISSUE = TokenActionSchema.enum.issue;
const REVOKE = TokenActionSchema.enum.revoke;
const CLIENT_ID = /^cli_[0-9a-z]{26}$/;
/** Registrations are open to anyone who reaches the Hub, so their rate is bounded: at most CLIENT_BURST per window. */
const CLIENT_BURST = 100;
const CLIENT_WINDOW_MS = 10 * 60 * 1000;
/** A client that obtained no token within this time is removed at a later registration. */
const UNUSED_CLIENT_MS = 24 * 60 * 60 * 1000;

type ExternalIdentityAuditBody = ReturnType<typeof MemberExternalIdentityAudit.parse>;

/** Derives a keyed SHA-256 HMAC hex digest for external-identity audit fields. */
export function externalIdentityAuditDigest(auditKey: Uint8Array, value: string): string {
  if (auditKey.byteLength !== 32) throw new TypeError('external identity audit key must be 32 bytes');
  return createHmac('sha256', auditKey).update(value).digest('hex');
}

/** Records a keyed-HMAC bind or unbind audit event without leaking plaintext external issuer/subject values. */
export async function appendExternalIdentityAudit(
  store: Pick<RecordStore, 'put'>,
  input: {
    auditKey: Uint8Array;
    action: ExternalIdentityAuditBody['action'];
    by: string;
    member: string;
    issuer: string;
    subject: string;
    at: string;
    reason?: ExternalIdentityAuditBody['reason'];
  },
  tx: Transaction,
): Promise<void> {
  const body = MemberExternalIdentityAudit.parse({
    schema: 'member-external-identity@1',
    action: input.action,
    by: input.by,
    member: input.member,
    issuer: externalIdentityAuditDigest(input.auditKey, input.issuer),
    subject: externalIdentityAuditDigest(input.auditKey, input.subject),
    at: input.at,
    ...(input.reason === undefined ? {} : { reason: input.reason }),
  });
  await store.put(
    {
      kind: 'action',
      schema: 'member-external-identity@1',
      provenance: 'observed',
      body,
      index: [
        { key: 'member.external_identity.member', value: input.member },
        { key: 'member.external_identity.action', value: input.action },
      ],
    },
    tx,
  );
}

/** Reused by member deletion, keeping a single named administrator-set namespace. */
export async function lockAdministratorSet(db:Database,tx:Transaction){await db.query('SELECT pg_advisory_xact_lock($1)',[ADMIN_SET_LOCK],tx);}

function userOf(row: Row): User {
  if (!isPermissionRole(row.role)) throw new IntegrityError('用户角色不在词表里', { detail: { user: row.id } });
  return {
    id: String(row.id),
    name: String(row.name),
    role: row.role,
    disabled: row.disabled === true,
    ...(row.deleted_at?{deleted_at:iso(row.deleted_at)}:{}),
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
  };
}

function tokenScopeOf(raw: unknown): TokenScope[] {
  if (!Array.isArray(raw)) throw new IntegrityError('授权范围格式不对');
  const out: TokenScope[] = [];
  for (const item of raw) {
    if (!isTokenScope(item)) throw new IntegrityError('授权范围不在词表里', { detail: { scope: item } });
    if (!out.includes(item)) out.push(item);
  }
  return out;
}

function tokenOf(row: Row): TokenInfo {
  return {
    id: String(row.id),
    user: String(row.user_id),
    label: String(row.label),
    client: row.client_id === null || row.client_id === undefined ? null : String(row.client_id),
    scope: tokenScopeOf(row.scope),
    created_at: iso(row.created_at),
    created_by: row.created_by === null ? null : String(row.created_by),
    last_used_at: isoOrNull(row.last_used_at),
    revoked_at: isoOrNull(row.revoked_at),
  };
}

function clientOf(row: Row): OAuthClient {
  return { id: String(row.id), name: String(row.name), redirect_uris: (row.redirect_uris as unknown[]).map(String), created_at: iso(row.created_at) };
}

function validName(name: unknown): string {
  if (typeof name !== 'string' || !NAME.test(name)) throw new TypeError('user names are 1 to 100 characters without control characters or surrounding spaces');
  return name;
}

function validRole(role: unknown): PermissionRole {
  if (!isPermissionRole(role)) throw new TypeError(`unknown role ${JSON.stringify(role)}`);
  return role;
}

export class PgPrincipals implements Principals {
  readonly #db: Database;
  readonly #now: () => Date;
  readonly #store: Pick<RecordStore, 'put'>;
  readonly #resolveAuditKey: () => Promise<Uint8Array>;

  /** `store` is the kit's record store; without one, a store on the same database writes the token_issuance records. */
  constructor(
    db: Database,
    now: () => Date,
    store?: Pick<RecordStore, 'put'>,
    auditKey?: Uint8Array | (() => Promise<Uint8Array>),
  ) {
    this.#db = db;
    this.#now = now;
    this.#store = store ?? createRecordStore(db, { maxRecordBytes: TOKEN_RECORD_BYTES, now });
    if (typeof auditKey === 'function') {
      this.#resolveAuditKey = auditKey;
    } else {
      const staticKey = auditKey ?? randomBytes(32);
      this.#resolveAuditKey = async () => staticKey;
    }
  }

  async bootstrapAdmin(name: string, credential?: { password: string; mustChange: boolean }): Promise<{ user: User; token: IssuedToken }> {
    const clean = validName(name);
    const hash = credential ? await hashPassword(credential.password) : null;
    return this.#db.transaction(async (tx) => {
      await this.#db.query('SELECT pg_advisory_xact_lock($1)', [ADMIN_SET_LOCK], tx);
      const admins = await this.#db.query('SELECT 1 FROM users WHERE role = $1 LIMIT 1', [ADMIN], tx);
      if ((admins.rowCount ?? 0) > 0) throw new ConflictError('已经有管理员；第一位管理员只能引导一次，之后由管理员添加用户');
      const user = await this.#insertUser(tx, clean, ADMIN, null, hash, credential?.mustChange);
      const token = await this.#issue(tx, user.id, '引导', null);
      return { user, token };
    });
  }

  async createUser(by: Principal, name: string, role: PermissionRole = USER, credential?: { password: string; mustChange: boolean }): Promise<User> {
    const clean = validName(name);
    const wanted = validRole(role);
    const hash = credential ? await hashPassword(credential.password) : null;
    return this.#db.transaction(async (tx) => {
      await this.#decider(tx, by, true);
      return this.#insertUser(tx, clean, wanted, by.id, hash, credential?.mustChange);
    });
  }

  async passwordState(userId: string): Promise<{ configured: boolean; mustChange: boolean; revision: number }> {
    const row = (await this.#db.query('SELECT password_hash IS NOT NULL AS configured, password_must_change, password_revision FROM users WHERE id = $1', [userId])).rows[0];
    return {configured: row?.configured === true, mustChange: row?.password_must_change === true, revision: Number(row?.password_revision ?? 0)};
  }

  async #verifyPasswordRow(name: string, password: string): Promise<PasswordCheck> {
    const row = typeof name === 'string' && NAME.test(name) ? (await this.#db.query('SELECT * FROM users WHERE name = $1 AND deleted_at IS NULL', [name])).rows[0] : undefined;
    const matches = await matchesPassword(password, row?.password_hash === undefined || row.password_hash === null ? null : String(row.password_hash));
    if (!matches || row === undefined) return { status: 'invalid' };
    if (row.disabled) return { status: 'disabled' };
    return { status: 'ok', user: userOf(row), revision: Number(row.password_revision), mustChange: row.password_must_change === true };
  }

  async verifyPassword(name: string, password: string): Promise<{ user: User; revision: number; mustChange: boolean } | null> {
    const checked = await this.#verifyPasswordRow(name, password);
    return checked.status === 'ok' ? { user: checked.user, revision: checked.revision, mustChange: checked.mustChange } : null;
  }

  async verifyPasswordDetailed(name: string, password: string): Promise<PasswordVerifyResult> {
    const checked = await this.#verifyPasswordRow(name, password);
    return checked.status === 'ok'
      ? { ok: true, user: checked.user, revision: checked.revision, mustChange: checked.mustChange }
      : { ok: false, reason: checked.status };
  }

  checkPassword(name: string, password: string): Promise<PasswordCheck> {
    return this.#verifyPasswordRow(name, password);
  }

  async openConsoleSession(userId: string, revision: number): Promise<IssuedToken | null> {
    return this.#db.transaction(async tx => {
      const row = (await this.#db.query('SELECT * FROM users WHERE id = $1 FOR SHARE', [userId], tx)).rows[0];
      if (!row || row.disabled || row.password_hash === null || Number(row.password_revision) !== revision) return null;
      const token = await this.#issue(tx,userId,'控制台登录',userId,null,true);
      return token;
    });
  }

  async issuePluginToken(userId: string, revision: number, label = ''): Promise<IssuedToken | null> {
    if (typeof label !== 'string' || [...label].length > 100 || /\p{Cc}/u.test(label)) throw new TypeError('token labels are at most 100 characters without control characters');
    return this.#db.transaction(async (tx) => {
      const row = (await this.#db.query('SELECT * FROM users WHERE id = $1 FOR SHARE', [userId], tx)).rows[0];
      if (!row || row.disabled || row.deleted_at || row.password_hash === null || row.password_must_change || Number(row.password_revision) !== revision) return null;
      return this.#issue(tx, userId, label, userId, null, false, [], true);
    });
  }

  async resetPassword(by: Principal, userId: string): Promise<string> {
    const password=initialPassword(), hash=await hashPassword(password);
    await this.#db.transaction(async tx => {
      await this.#decider(tx,by,true);
      await this.#locked(tx,userId);
      await this.#replacePassword(tx,by,userId,hash,true);
    });
    return password;
  }

  async changePassword(by: Principal, current: string, next: string): Promise<boolean> {
    const policyProblem = passwordPolicyProblem(next, { username: by.name });
    if (policyProblem !== null) throw new TypeError(policyProblem);
    const found=await this.#db.query('SELECT password_hash, password_revision FROM users WHERE id = $1 AND NOT disabled',[by.id]);
    const row=found.rows[0];
    if (!row || !await matchesPassword(current,row.password_hash === null ? null : String(row.password_hash)) || next === current) return false;
    const hash=await hashPassword(next);
    return this.#db.transaction(async tx => {
      await this.#decider(tx,by,false);
      const locked=(await this.#db.query('SELECT password_revision FROM users WHERE id = $1 FOR UPDATE',[by.id],tx)).rows[0];
      if (Number(locked?.password_revision) !== Number(row.password_revision)) return false;
      await this.#replacePassword(tx,by,by.id,hash,false);
      return true;
    });
  }

  /**
   * Ends the tokens that live and die with a login: console sessions, plugin logins and the tokens handed to the model (R01 R[16],
   * which a password change, a reset or the disabling of the account must not leave behind), one revocation record each.
   */
  async #revokeSessionTokens(tx: PgTransaction, by: string, userId: string, at: string): Promise<void> {
    await this.#revokeWhere(tx, by, userId, at, `(console_session OR plugin_login OR ${IS_MODEL_TOKEN})`);
  }

  /**
   * Ends every live token handed to the model for an account, one revocation record each. The tokens table does not say for which
   * token of the account each was minted (a link would need a migration), so a revoked token ends them all: the next start_run of
   * a client that still has a token of its own hands it a new one.
   */
  async #revokeModelTokens(tx: PgTransaction, by: string, userId: string, at: string): Promise<void> {
    await this.#revokeWhere(tx, by, userId, at, IS_MODEL_TOKEN);
  }

  async #revokeWhere(tx: PgTransaction, by: string, userId: string, at: string, which: string): Promise<void> {
    const revoked = await this.#db.query(
      `UPDATE tokens SET revoked_at=$2, revoked_by=$1 WHERE user_id=$3 AND ${which} AND revoked_at IS NULL RETURNING id`,
      [by, at, userId],
      tx,
    );
    for (const token of revoked.rows.map((row) => String(row.id)).sort()) {
      await appendTokenIssuance(this.#store, { action: REVOKE, token, user: userId, by, at }, tx);
    }
  }

  async #replacePassword(tx: PgTransaction, by: Principal, userId: string, hash: string, mustChange: boolean): Promise<void> {
    const at=this.#now().toISOString();
    const row=(await this.#db.query('UPDATE users SET password_hash=$2, password_must_change=$3, password_revision=password_revision+1, updated_at=$4 WHERE id=$1 RETURNING *',[userId,hash,mustChange,at],tx)).rows[0];
    await this.#revokeSessionTokens(tx, by.id, userId, at);
    await this.#db.query('INSERT INTO user_history (user_id,name,role,disabled,changed_by,changed_at,password_changed) VALUES ($1,$2,$3,$4,$5,$6,true)',[userId,row.name,row.role,row.disabled,by.id,at],tx);
  }

  async setRole(by: Principal, userId: string, role: PermissionRole): Promise<User> {
    const wanted = validRole(role);
    return this.#db.transaction(async (tx) => {
      await this.#db.query('SELECT pg_advisory_xact_lock($1)', [ADMIN_SET_LOCK], tx);
      await this.#decider(tx, by, true);
      const current = await this.#locked(tx, userId);
      if (current.role === wanted) return current;
      if (isAdmin(current) && !current.disabled) await this.#keepAnAdmin(tx, current.id);
      return this.#update(tx, current, { role: wanted, disabled: current.disabled }, by.id);
    }).finally(retireReadScope);
  }

  async setDisabled(
    by: Principal,
    userId: string,
    disabled: boolean,
    options?: { beforeDisable?: (target: User, tx: Transaction) => Promise<void> },
  ): Promise<User> {
    if (typeof disabled !== 'boolean') throw new TypeError('disabled must be a boolean');
    return this.#db.transaction(async (tx) => {
      await this.#db.query('SELECT pg_advisory_xact_lock($1)', [ADMIN_SET_LOCK], tx);
      await this.#decider(tx, by, true);
      const current = await this.#locked(tx, userId);
      if (disabled && !current.disabled && isAdmin(current)) await this.#keepAnAdmin(tx, current.id);
      if (disabled && options?.beforeDisable) await options.beforeDisable(current, tx);
      if (current.disabled === disabled) return current;
      const updated = await this.#update(tx, current, { role: current.role, disabled }, by.id);
      if (disabled) {
        const at = this.#now().toISOString();
        await this.#revokeSessionTokens(tx, by.id, userId, at);
        const removed = await this.#db.query<{ issuer: string; subject: string }>(
          'DELETE FROM external_member_identities WHERE owner = $1 RETURNING issuer, subject',
          [userId],
          tx,
        );
        const rows = [...removed.rows].sort(
          (a, b) => String(a.issuer).localeCompare(String(b.issuer)) || String(a.subject).localeCompare(String(b.subject)),
        );
        if (rows.length > 0) {
          const auditKey = await this.#resolveAuditKey();
          for (const row of rows) {
            await appendExternalIdentityAudit(
              this.#store,
              {
                auditKey,
                action: 'unbind',
                by: by.id,
                member: userId,
                issuer: String(row.issuer),
                subject: String(row.subject),
                at,
                reason: 'disabled',
              },
              tx,
            );
          }
        }
      }
      return updated;
    }).finally(retireReadScope);
  }

  async rename(by: Principal, userId: string, name: string): Promise<User> {
    const clean = validName(name);
    return this.#db.transaction(async (tx) => {
      await this.#decider(tx, by, true);
      // Refuses an unknown account and a deleted member (whose row the tombstone trigger also keeps as it is).
      const current = await this.#locked(tx, userId);
      if (current.name === clean) throw new ConflictError('新名字与现在的名字相同');
      // Unique among live accounts only (users_live_name, migration 19): a deleted member's name is free, as for createUser.
      const taken = await this.#db.query('SELECT 1 FROM users WHERE name = $1 AND deleted_at IS NULL', [clean], tx);
      if ((taken.rowCount ?? 0) > 0) throw new ConflictError('用户名已经存在');
      const at = this.#now().toISOString();
      let row: Row | undefined;
      try {
        row = (await this.#db.query('UPDATE users SET name = $2, updated_at = $3 WHERE id = $1 RETURNING *', [current.id, clean, at], tx)).rows[0];
      } catch (error) {
        // A concurrent rename or creation that took the name first.
        if ((error as { code?: unknown }).code === '23505') throw new ConflictError('用户名已经存在');
        throw error;
      }
      await this.#snapshot(tx, current.id, clean, current.role, current.disabled, by.id, at);
      return userOf(row!);
    }).finally(retireReadScope);
  }

  async lockActive(by: Principal, tx: Transaction, owners: readonly string[] = []): Promise<Principal> {
    const ids = [...new Set([by?.id, ...owners])].sort();
    if (ids.some(id => typeof id !== 'string' || !USER_ID.test(id))) throw new AccessError('对象不存在或无权读取');
    // FOR SHARE conflicts with deactivation's FOR UPDATE, but lets independent active writes proceed concurrently.
    const rows = (await this.#db.query('SELECT * FROM users WHERE id = ANY($1::text[]) ORDER BY id FOR SHARE', [ids], tx)).rows;
    if (rows.length !== ids.length || rows.some(row => row.disabled)) throw new AccessError('对象不存在或无权读取');
    const actor = userOf(rows.find(row => row.id === by.id)!);
    return {id: actor.id, name: actor.name, role: actor.role};
  }

  async get(userId: string): Promise<User | null> {
    if (typeof userId !== 'string' || !USER_ID.test(userId)) return null;
    const snapshot = requestPermissions(userId); if (snapshot) return snapshot.user;
    const row = (await this.#db.query('SELECT * FROM users WHERE id = $1', [userId])).rows[0];
    return row === undefined ? null : userOf(row);
  }

  async bindExternalIdentity(by: Principal, issuer: string, subject: string): Promise<void> {
    await this.#db.transaction(async (tx) => {
      await this.lockActive(by, tx);
      const inserted = await this.#db.query(
        'INSERT INTO external_member_identities(issuer,subject,owner) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1',
        [issuer, subject, by.id],
        tx,
      );
      if (inserted.rowCount) {
        const auditKey = await this.#resolveAuditKey();
        await appendExternalIdentityAudit(
          this.#store,
          {
            auditKey,
            action: 'bind',
            by: by.id,
            member: by.id,
            issuer,
            subject,
            at: this.#now().toISOString(),
          },
          tx,
        );
        return;
      }
      const match = await this.#db.query('SELECT 1 FROM external_member_identities WHERE issuer=$1 AND subject=$2 AND owner=$3', [issuer, subject, by.id], tx);
      if (!match.rowCount) throw new ConflictError('此身份或当前成员已有不同绑定');
    });
  }

  async unbindExternalIdentity(by: Principal, userId: string, issuer?: string): Promise<number> {
    if (!USER_ID.test(userId)) throw new ConflictError('成员编号格式不对');
    return this.#db.transaction(async (tx) => {
      if (by.id === userId) {
        await this.lockActive(by, tx);
      } else {
        await this.#decider(tx, by, true);
        const found = await this.#db.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId], tx);
        if (!found.rowCount) throw new ConflictError('成员不存在');
      }
      const removed = issuer === undefined
        ? await this.#db.query<{ issuer: string; subject: string }>(
            'DELETE FROM external_member_identities WHERE owner = $1 RETURNING issuer, subject',
            [userId],
            tx,
          )
        : await this.#db.query<{ issuer: string; subject: string }>(
            'DELETE FROM external_member_identities WHERE owner = $1 AND issuer = $2 RETURNING issuer, subject',
            [userId, issuer],
            tx,
          );
      const at = this.#now().toISOString();
      const rows = [...removed.rows].sort(
        (a, b) => String(a.issuer).localeCompare(String(b.issuer)) || String(a.subject).localeCompare(String(b.subject)),
      );
      if (rows.length > 0) {
        const auditKey = await this.#resolveAuditKey();
        for (const row of rows) {
          await appendExternalIdentityAudit(
            this.#store,
            {
              auditKey,
              action: 'unbind',
              by: by.id,
              member: userId,
              issuer: String(row.issuer),
              subject: String(row.subject),
              at,
              reason: 'manual',
            },
            tx,
          );
        }
      }
      return rows.length;
    });
  }

  async externalIdentities(owner: string): Promise<readonly string[]> {
    if (!USER_ID.test(owner)) return [];
    const result = await this.#db.query<{ issuer: string }>(
      'SELECT issuer FROM external_member_identities WHERE owner = $1 ORDER BY issuer',
      [owner],
    );
    return result.rows.map((row) => String(row.issuer));
  }

  async externalSubject(owner: string, issuer: string): Promise<string | null> {
    const result = await this.#db.query('SELECT e.subject FROM external_member_identities e JOIN users u ON u.id=e.owner WHERE u.id=$1 AND e.issuer=$2 AND NOT u.disabled AND u.deleted_at IS NULL', [owner, issuer]);
    return result.rows.length ? String(result.rows[0].subject) : null;
  }

  async externalMember(issuer: string, subject: string): Promise<User | null> {
    const result = await this.#db.query('SELECT u.* FROM external_member_identities e JOIN users u ON u.id=e.owner WHERE e.issuer=$1 AND e.subject=$2 AND NOT u.disabled AND u.deleted_at IS NULL', [issuer, subject]);
    return result.rows.length ? userOf(result.rows[0]) : null;
  }

  async externalIdentityBindings(owner: string): Promise<{ issuer: string; bound_at: string }[]> {
    if (!USER_ID.test(owner)) return [];
    const result = await this.#db.query<{ issuer: string; bound_at: unknown }>(
      'SELECT issuer, bound_at FROM external_member_identities WHERE owner = $1 ORDER BY bound_at, issuer',
      [owner],
    );
    return result.rows.map((row) => ({ issuer: String(row.issuer), bound_at: iso(row.bound_at) }));
  }

  async fullNames(ids: readonly string[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids)].filter((id) => typeof id === 'string' && USER_ID.test(id));
    if (wanted.length === 0) return new Map();
    const result = await this.#db.query<{ id: string; full_name: string }>(
      'SELECT id, full_name FROM users WHERE id = ANY($1::text[]) AND full_name IS NOT NULL AND deleted_at IS NULL',
      [wanted],
    );
    return new Map(result.rows.map((row) => [String(row.id), String(row.full_name)]));
  }

  async setFullName(by: Principal, fullName: string | null): Promise<string | null> {
    // The console checks what was typed with fullNameOf and passes the result; anything else is a caller's mistake.
    const checked = fullNameOf(fullName ?? '');
    if (!checked.ok || checked.value !== fullName) {
      throw new TypeError(`full names are null or 1 to ${FULL_NAME_MAX} characters without control characters or surrounding spaces`);
    }
    return this.#db.transaction(async (tx) => {
      // Only the caller's own row, and only while his account is active (a deleted member's row is a frozen tombstone).
      const actor = await this.lockActive(by, tx);
      await this.#db.query('UPDATE users SET full_name = $2, updated_at = $3 WHERE id = $1', [actor.id, checked.value, this.#now().toISOString()], tx);
      return checked.value;
    }).finally(retireReadScope);
  }

  async findByName(name: string): Promise<User | null> {
    if (typeof name !== 'string') return null;
    const row = (await this.#db.query('SELECT * FROM users WHERE name = $1 AND deleted_at IS NULL', [name])).rows[0];
    return row === undefined ? null : userOf(row);
  }

  async list(): Promise<User[]> {
    return (await this.#db.query('SELECT * FROM users ORDER BY created_at, id')).rows.map(userOf);
  }

  async some(ids: readonly string[]): Promise<User[]> {
    const wanted = ids.filter((id) => typeof id === 'string' && USER_ID.test(id));
    if (wanted.length === 0) return [];
    return (await this.#db.query('SELECT * FROM users WHERE id = ANY($1::text[])', [wanted])).rows.map(userOf);
  }

  async history(userId: string): Promise<UserChange[]> {
    if (typeof userId !== 'string' || !USER_ID.test(userId)) return [];
    const rows = (await this.#db.query('SELECT * FROM user_history WHERE user_id = $1 ORDER BY seq', [userId])).rows;
    return rows.map((row) => ({
      user: String(row.user_id),
      name: String(row.name),
      role: validRole(row.role),
      disabled: row.disabled === true,
      ...(row.deleted_at?{deleted_at:iso(row.deleted_at)}:{}),
      changed_by: row.changed_by === null ? null : String(row.changed_by),
      changed_at: iso(row.changed_at),
      ...(row.password_changed === true ? {password_changed:true as const} : {}),
    }));
  }

  async issueToken(by: Principal, userId: string, label = '', client?: string, scope: readonly TokenScope[] = []): Promise<IssuedToken> {
    // Characters are code points, as PostgreSQL's length() and the name checks count them.
    if (typeof label !== 'string' || [...label].length > 100 || /\p{Cc}/u.test(label)) throw new TypeError('token labels are at most 100 characters without control characters');
    if (client !== undefined && (typeof client !== 'string' || !CLIENT_ID.test(client))) throw new TypeError('client ids are cli_<ULID>');
    if (!Array.isArray(scope) || scope.some((item) => !isTokenScope(item))) throw new TypeError('token scopes must come from token_scope');
    const scopes = [...new Set(scope)];
    if (scopes.length > 0 && client === undefined) throw new TypeError('token scope requires a registered client');
    return this.#db.transaction(async (tx) => {
      const decider = await this.#decider(tx, by, false);
      if (!isAdmin(decider) && decider.id !== userId) throw new AccessError('只有管理员可以为别人签发令牌');
      const target = await this.#locked(tx, userId);
      if (target.disabled) throw new ConflictError(`用户${labelOf('account_status','disabled')}，不能签发令牌`);
      if (client !== undefined && (await this.#db.query('SELECT 1 FROM oauth_clients WHERE id = $1', [client], tx)).rowCount === 0) throw new ConflictError('没有这个客户端');
      return this.#issue(tx, target.id, label, decider.id, client ?? null, false, scopes);
    });
  }

  async issueModelToken(by: Principal, client: string | null, calledWith?: string): Promise<IssuedToken> {
    if (client !== null && (typeof client !== 'string' || !CLIENT_ID.test(client))) throw new TypeError('client ids are cli_<ULID>');
    if (calledWith !== undefined && (typeof calledWith !== 'string' || !TOKEN_ID.test(calledWith))) throw new TypeError('token ids are tok_<ULID>');
    return this.#db.transaction(async (tx) => {
      const decider = await this.#decider(tx, by, false);
      const target = await this.#locked(tx, decider.id);
      if (target.disabled) throw new ConflictError(`用户${labelOf('account_status','disabled')}，不能签发令牌`);
      if (client !== null && (await this.#db.query('SELECT 1 FROM oauth_clients WHERE id = $1', [client], tx)).rowCount === 0) throw new ConflictError('没有这个客户端');
      if (calledWith !== undefined) {
        // The token the call came with must still be live where the new one is written: revoking it takes this row FOR UPDATE and then
        // ends every token handed to the model, so a revocation either comes first (and this is refused) or finds the new one.
        const live = await this.#db.query(
          'SELECT 1 FROM tokens WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > $3) FOR SHARE',
          [calledWith, target.id, this.#now().toISOString()],
          tx,
        );
        if (live.rowCount === 0) throw new ConflictError('发出这次调用的令牌已经吊销或到期，不再签发给模型的令牌');
      }
      return this.#issue(tx, target.id, MODEL_TOKEN_LABEL, decider.id, client, false, [], false, MODEL_TOKEN_MS);
    });
  }

  async revokeToken(by: Principal, tokenId: string): Promise<boolean> {
    if (typeof tokenId !== 'string' || !TOKEN_ID.test(tokenId)) return false;
    return this.#db.transaction(async (tx) => {
      const decider = await this.#decider(tx, by, false);
      const row = (await this.#db.query(`SELECT user_id, console_session, ${IS_MODEL_TOKEN} AS model FROM tokens WHERE id = $1 FOR UPDATE`, [tokenId], tx)).rows[0];
      // Someone else's token looks exactly like an absent one.
      if (row === undefined || (!isAdmin(decider) && row.user_id !== decider.id)) return false;
      const at = this.#now().toISOString();
      const result = await this.#db.query(
        'UPDATE tokens SET revoked_at = $2, revoked_by = $3 WHERE id = $1 AND revoked_at IS NULL',
        [tokenId, at, decider.id],
        tx,
      );
      if (result.rowCount !== 1) return false;
      await appendTokenIssuance(this.#store, { action: REVOKE, token: tokenId, user: String(row.user_id), by: decider.id, at }, tx);
      // What was handed to the model for calls made with this token ends with it (R01 R[16]); a console session was never called with
      // and a token handed to the model has none of its own.
      if (row.model !== true && row.console_session !== true) await this.#revokeModelTokens(tx, decider.id, String(row.user_id), at);
      return true;
    });
  }

  async revokeTokenValue(token: string): Promise<boolean> {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
    return this.#db.transaction(async (tx) => {
      const at = this.#now().toISOString();
      const row = (await this.#db.query(
        `UPDATE tokens SET revoked_at = $2, revoked_by = user_id WHERE sha256 = $1 AND revoked_at IS NULL RETURNING id, user_id, console_session, ${IS_MODEL_TOKEN} AS model`,
        [sha256Hex(token), at],
        tx,
      )).rows[0];
      if (row === undefined) return false;
      // The holder revoked it by its value (RFC 7009): the account it acts as is the one that acted.
      await appendTokenIssuance(this.#store, { action: REVOKE, token: String(row.id), user: String(row.user_id), by: String(row.user_id), at }, tx);
      if (row.model !== true && row.console_session !== true) await this.#revokeModelTokens(tx, String(row.user_id), String(row.user_id), at);
      return true;
    });
  }

  async tokens(userId: string): Promise<TokenInfo[]> {
    return (await this.tokensMany([userId])).get(userId)??[];
  }
  async tokensMany(userIds:readonly string[]):Promise<Map<string,TokenInfo[]>>{
    const ids=[...new Set(userIds.filter(id=>typeof id==='string'&&USER_ID.test(id)))],out=new Map<string,TokenInfo[]>(ids.map(id=>[id,[]]));
    if(!ids.length)return out;
    // A token past its end is dead whether or not anyone revoked it (the one handed to the model is not revoked when it runs out), so
    // it is not a client any more and not listed: its issuance record keeps the history.
    const rows=(await this.#db.query('SELECT id,user_id,label,client_id,scope,created_at,created_by,last_used_at,revoked_at FROM tokens WHERE user_id=ANY($1::text[]) AND NOT console_session AND (expires_at IS NULL OR expires_at > $2) ORDER BY created_at DESC,id DESC',[ids,this.#now().toISOString()])).rows;
    for(const row of rows)out.get(String(row.user_id))!.push(tokenOf(row));return out;
  }

  async registerClient(name: string, redirectUris: readonly string[]): Promise<OAuthClient> {
    if (typeof name !== 'string' || !NAME.test(name)) throw new TypeError('client names are 1 to 100 characters without control characters or surrounding spaces');
    if (!Array.isArray(redirectUris) || redirectUris.length < 1 || redirectUris.length > 10 || redirectUris.some((uri) => typeof uri !== 'string' || uri.length > 2000)) {
      throw new TypeError('a client has 1 to 10 redirect URIs of at most 2000 characters');
    }
    return this.#db.transaction(async (tx) => {
      await this.#db.query('SELECT pg_advisory_xact_lock($1)', [CLIENT_LOCK], tx);
      const at = this.#now();
      // Registrations cost nothing, so the ones that never led anywhere do not stay: a bounded batch per registration.
      await this.#db.query(
        `DELETE FROM oauth_clients WHERE id IN (
           SELECT c.id FROM oauth_clients c
            WHERE c.created_at < $1
              AND NOT EXISTS (SELECT 1 FROM tokens t WHERE t.client_id = c.id)
            ORDER BY c.created_at LIMIT 100)`,
        [new Date(at.getTime() - UNUSED_CLIENT_MS).toISOString()],
        tx,
      );
      const recent = (await this.#db.query('SELECT count(*)::int AS n FROM oauth_clients WHERE created_at > $1', [new Date(at.getTime() - CLIENT_WINDOW_MS).toISOString()], tx)).rows[0];
      if (Number(recent.n) >= CLIENT_BURST) throw new LimitError('最近登记的客户端太多，请稍后再登记');
      const row = (
        await this.#db.query('INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES ($1, $2, $3, $4) RETURNING *', [newId('cli'), name, [...redirectUris], at.toISOString()], tx)
      ).rows[0];
      return clientOf(row);
    });
  }

  async client(clientId: string): Promise<OAuthClient | null> {
    return (await this.clientsMany([clientId])).get(clientId)??null;
  }
  async clientsMany(clientIds:readonly string[]):Promise<Map<string,OAuthClient>>{
    const ids=[...new Set(clientIds.filter(id=>typeof id==='string'&&CLIENT_ID.test(id)))];if(!ids.length)return new Map();
    return new Map((await this.#db.query('SELECT * FROM oauth_clients WHERE id=ANY($1::text[])',[ids])).rows.map(row=>{const client=clientOf(row);return [client.id,client];}));
  }

  async authenticate(authorization:string|null|undefined):Promise<Principal|null>{return (await this.#authenticate(authorization,'any'))?.principal??null;}
  authenticateAccessToken(authorization:string|null|undefined){return this.#authenticate(authorization,'access');}
  async authenticateConsoleSession(authorization:string|null|undefined):Promise<Principal|null>{return (await this.#authenticate(authorization,'console'))?.principal??null;}
  identify(authorization:string|null|undefined){return this.#authenticate(authorization,'any');}
  /** Whether an access token is live now, read without recording a use: the Hub's own check of a token it handed out is not its holder's use. */
  async tokenIsLive(authorization:string|null|undefined):Promise<boolean>{return (await this.#lookup(authorization,'access'))!==null;}
  /** The live token and its enabled account behind a Bearer value, or null. It only reads; #authenticate is what counts as a use. */
  async #lookup(authorization:string|null|undefined,kind:'any'|'access'|'console'):Promise<Row|null>{
    if (typeof authorization !== 'string' || authorization.length > 200) return null;
    const match = BEARER.exec(authorization);
    if (match === null) return null;
    const row = (
      await this.#db.query(
        `SELECT t.id AS token_id, t.client_id, t.scope, ${IS_MODEL_TOKEN} AS model, u.id, u.name, u.role FROM tokens t JOIN users u ON u.id = t.user_id
          WHERE t.sha256 = $1 AND t.revoked_at IS NULL AND NOT u.disabled AND (t.expires_at IS NULL OR t.expires_at > $2)
            AND ($3 = 'any' OR ($3 = 'access' AND NOT t.console_session) OR ($3 = 'console' AND t.console_session))`,
        [sha256Hex(match[1]),this.#now().toISOString(),kind],
      )
    ).rows[0];
    return row === undefined || !isPermissionRole(row.role) ? null : row;
  }
  async #authenticate(authorization:string|null|undefined,kind:'any'|'access'|'console'):Promise<{principal:Principal;token_id:string;client_id:string|null;scope:readonly TokenScope[];model:boolean}|null>{
    const row = await this.#lookup(authorization, kind);
    if (row === null) return null;
    const scope = tokenScopeOf(row.scope);
    const now = this.#now();
    await this.#db.query('UPDATE tokens SET last_used_at = $2 WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < $3)', [
      row.token_id,
      now.toISOString(),
      new Date(now.getTime() - LAST_USED_STEP_MS).toISOString(),
    ]);
    return {principal:{id:String(row.id),name:String(row.name),role:row.role as PermissionRole},token_id:String(row.token_id),client_id:row.client_id===null?null:String(row.client_id),scope,model:row.model===true};
  }

  /** The acting account as stored now: it must exist and be enabled, and be an admin when `adminOnly`. */
  async #decider(tx: PgTransaction, by: Principal, adminOnly: boolean): Promise<User> {
    const id = typeof by?.id === 'string' && USER_ID.test(by.id) ? by.id : null;
    const row = id === null ? undefined : (await this.#db.query('SELECT * FROM users WHERE id = $1', [id], tx)).rows[0];
    const user = row === undefined ? null : userOf(row);
    if (user === null || user.disabled) throw new AccessError('操作人不是有效的 Hub 账号');
    if (adminOnly && !isAdmin(user)) throw new AccessError('只有管理员可以管理用户和角色');
    return user;
  }

  async #locked(tx: PgTransaction, userId: string): Promise<User> {
    const row = typeof userId === 'string' && USER_ID.test(userId) ? (await this.#db.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId], tx)).rows[0] : undefined;
    if (row === undefined) throw new ConflictError('没有这个用户');
    if(row.deleted_at)throw new ConflictError(labelOf('account_status','deleted'));
    return userOf(row);
  }

  async #keepAnAdmin(tx: PgTransaction, leaving: string): Promise<void> {
    const others = await this.#db.query('SELECT 1 FROM users WHERE role = $1 AND NOT disabled AND id <> $2 LIMIT 1', [ADMIN, leaving], tx);
    if ((others.rowCount ?? 0) === 0) throw new ConflictError('这是最后一位启用中的管理员，不能撤下或停用');
  }

  async #insertUser(tx: PgTransaction, name: string, role: PermissionRole, by: string | null, hash: string | null = null, mustChange = false): Promise<User> {
    const at = this.#now().toISOString();
    const id = newId('usr');
    const inserted = await this.#db.query(
      'INSERT INTO users (id, name, role, disabled, created_at, updated_at, password_hash, password_must_change, password_revision) VALUES ($1, $2, $3, false, $4, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING *',
      [id, name, role, at, hash, mustChange, hash === null ? 0 : 1],
      tx,
    );
    if (inserted.rows[0] === undefined) throw new ConflictError('用户名已经存在');
    await this.#snapshot(tx, id, name, role, false, by, at);
    return userOf(inserted.rows[0]);
  }

  async #update(tx: PgTransaction, current: User, next: { role: PermissionRole; disabled: boolean }, by: string): Promise<User> {
    const at = this.#now().toISOString();
    const row = (
      await this.#db.query('UPDATE users SET role = $2, disabled = $3, updated_at = $4 WHERE id = $1 RETURNING *', [current.id, next.role, next.disabled, at], tx)
    ).rows[0];
    await this.#snapshot(tx, current.id, current.name, next.role, next.disabled, by, at);
    return userOf(row);
  }

  async #snapshot(tx: PgTransaction, userId: string, name: string, role: PermissionRole, disabled: boolean, by: string | null, at: string): Promise<void> {
    await this.#db.query(
      'INSERT INTO user_history (user_id, name, role, disabled, changed_by, changed_at) VALUES ($1, $2, $3, $4, $5, $6)',
      [userId, name, role, disabled, by, at],
      tx,
    );
  }

  async #issue(tx: PgTransaction, userId: string, label: string, by: string | null, client: string | null = null, consoleSession = false, scope: readonly TokenScope[] = [], pluginLogin = false, lifetimeMs: number | null = null): Promise<IssuedToken> {
    const token = randomBytes(32).toString('base64url');
    const id = newId('tok');
    const now = this.#now();
    const at = now.toISOString();
    const expires = consoleSession ? new Date(now.getTime() + CONSOLE_SESSION_MS).toISOString() : lifetimeMs === null ? null : new Date(now.getTime() + lifetimeMs).toISOString();
    await this.#db.query(
      'INSERT INTO tokens (id, user_id, sha256, label, created_at, created_by, client_id, console_session, plugin_login, expires_at, scope) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
      [id, userId, sha256Hex(token), label, at, by, client, consoleSession, pluginLogin, expires, [...scope]],
      tx,
    );
    await appendTokenIssuance(this.#store, { action: ISSUE, token: id, user: userId, by, at, label, client, console_session: consoleSession, expires_at: expires, ...(scope.length > 0 ? { scope: [...scope] } : {}) }, tx);
    return { id, user: userId, token, label, created_at: at, ...(expires === null ? {} : { expires_at: expires }) };
  }
}
