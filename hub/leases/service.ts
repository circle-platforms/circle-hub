// The lease service (D04 R[0], core step C2). One row per key in the `leases` table: the unique constraint makes
// acquisition atomic (two acquirers of one key cannot both win), an expired or released row is taken over in place
// with the fencing token incremented, and one clock decides expiry everywhere (the service's `now`: the database
// clock by default, injectable for tests — a caller never brings its own moment). Every change appends its lease
// action record (B05, action kind `lease`) in the same transaction. Keys are sorted before they are touched, so two
// acquires of the same key set in opposite orders cannot deadlock. The vocabulary stays neutral: keys are strings
// under a prefix; this module names no device, bench or product.
import { isId, newId } from '../records/ids.ts';
import { createRecordStore, type RecordStore, type ActionBody, type Page, type StoredRecord, type Transaction } from '../records/api.ts';
import { DEFAULT_LIMITS } from '../config/index.ts';
import { RECORD_SCHEMAS } from '../records/constants.ts';
import type { Database, PgTransaction } from '../records/api.ts';
import type { LeaseOp } from '../../contracts/generated/vocabulary.ts';
import { LeaseRegistrationDetail, LeaseDetail } from '../../contracts/src/records.ts';

/** Why something was refused: in Chinese for the people who read it, and in English beside it for a model (hub/server/for-model.ts). */
export interface Reason {
  message: string;
  english: { message: string };
}

/** The holder of a lease: the user and the run (a lease is held by a run, D04 R[0]). */
export interface Holder {
  user: string;
  run: string;
}

export type AcquireOutcome =
  | {
      ok: true;
      lease: string;
      keys: string[];
      until: string | null;
      /** The fencing token after this operation: monotonic per key row, 1 on a fresh acquire. */
      token: number;
    }
  | ({ ok: false; code: 'LEASE_UNAVAILABLE' | 'LEASE_PREFIX' | 'LEASE_TTL' | 'LEASE_EXPIRED'; earliestFree?: string; holder?: TakenBy } & Reason);

/** Who holds a taken key: the run and user of the row and when they took it (test-bed search shows the same to others). */
export interface TakenBy {
  key: string;
  run: string;
  user: string;
  acquired_at: string;
}

export type ChangeOutcome =
  | { ok: true; lease: string; until: string | null; token: number }
  | ({ ok: false; code: 'LEASE_UNAVAILABLE' | 'LEASE_EXPIRED' | 'LEASE_TTL' | 'LEASE_NO_ROW' } & Reason);

/** Read-only current row for trusted callers enforcing fences. Never sent to a model or client. */
export interface HolderSnapshot {
  key: string;
  lease: string;
  /** Monotonic operation counter: extend and release also raise it; equality alone is not continuity. */
  fencing: number;
  user: string;
  run: string;
  released: boolean;
  expires_at: string | null;
}

export type RegistrationOutcome = { ok: true; prefix: string; owner: string } |
  ({ ok: false; code: 'LEASE_UNAVAILABLE' } & Reason);

/** What a non-administrator claims for himself: the prefix, the declared prefix it lies under, and the account that claims it. */
export interface Claim {
  prefix: string;
  declaredPrefix: string;
  owner: string;
  by: string;
}

/**
 * What the lease service cannot know and its caller can: whether a prefix is already somebody's by another way than a
 * registration (the assembly knows the executors). It answers why the claimant is refused when the claim must not stand,
 * or null when nothing known to the Hub stands in its way. It is asked for claims by non-administrators only.
 */
export type ClaimGuard = (claim: Claim) => Promise<Reason | null>;

export interface ServiceOptions {
  /** The clock the service reads (never Date.now of the process); default: the database clock. */
  now?: () => Promise<Date>;
  /** The configured records store, sharing the lease transaction; defaults to the standard record limit. */
  records?: RecordStore;
  /** Asked before a non-administrator's registration; without one, only the registrations themselves stand in his way. */
  claimGuard?: ClaimGuard;
}

const KEY = /^[a-z0-9][a-z0-9:._/-]{0,199}$/;

const refusal = <C extends string>(code: C, message: string, english: string): { ok: false; code: C } & Reason => ({ ok: false, code, message, english: { message: english } });

/** A refusal thrown inside the transaction so the whole acquire rolls back (all or nothing). */
class RefusedLease extends Error {
  readonly outcome: { ok: false; code: string; earliestFree?: string } & Reason;
  constructor(outcome: { ok: false; code: string; earliestFree?: string } & Reason) {
    super(outcome.message);
    this.outcome = outcome;
  }
}

interface Row {
  key: string;
  lease_id: string;
  run_id: string;
  user_id: string;
  token: bigint;
  acquired_at: Date;
  expires_at: Date | null;
  released_at: Date | null;
  [column: string]: unknown;
}

/** A lease service over one database; state lives in the table only, so a new object sees the same state. */
export class LeaseService {
  readonly #db: Database;
  readonly #now: (tx?: PgTransaction) => Promise<Date>;
  readonly #records: RecordStore;
  readonly #claimGuard: ClaimGuard | undefined;

  constructor(db: Database, options: ServiceOptions = {}) {
    this.#db = db;
    this.#claimGuard = options.claimGuard;
    this.#records = options.records ?? createRecordStore(db, { maxRecordBytes: DEFAULT_LIMITS.maxRecordBytes, now: () => new Date() });
    this.#now = options.now ?? (async (tx?: PgTransaction) => (await db.query<{ now: Date }>('SELECT clock_timestamp()::timestamptz AS now',[],tx)).rows[0]!.now);
  }

  /** Acquires every key under one lease (all or nothing) for the holder; refusal carries the earliest free moment. */
  async acquire(input: { keys: string[]; ttlSeconds?: number; holder: Holder; prefix: string; maxTtlSeconds?: number }): Promise<AcquireOutcome> {
    // The holder's ids are real ids (the action record's LeaseDetail demands them).
    if (!isId('usr', input.holder.user) || !isId('run', input.holder.run)) {
      return refusal('LEASE_UNAVAILABLE', '持有者要写成真实的用户号和运行号', 'The holder must be a user id and a run id');
    }
    const problems = this.#validate(input.keys, input.prefix, input.ttlSeconds, input.maxTtlSeconds);
    if (problems !== null) return problems;
    // One order for everyone: two acquires of the same key set, given in opposite orders, cannot deadlock.
    const keys = [...input.keys].sort();
    return this.#db
      .transaction(async (tx) => {
        await this.#ownershipLock(tx);
        const now = await this.#nowIn(tx);
        const until = input.maxTtlSeconds === undefined ? null : new Date(now.getTime() + input.ttlSeconds! * 1000);
        const lease = newId('lse');
        const rows: Array<{ key: string; token: number }> = [];
        for (const key of keys) {
          const taken = await this.#db.query<{ token: bigint }>(
            `UPDATE leases SET lease_id = $2, run_id = $3, user_id = $4, token = token + 1, acquired_at = $6, expires_at = $5, released_at = NULL
             WHERE key = $1 AND (expires_at <= $6 OR released_at IS NOT NULL) RETURNING token`,
            [key, lease, input.holder.run, input.holder.user, until, now],
            tx,
          );
          if (taken.rows.length > 0) {
            rows.push({ key, token: Number(taken.rows[0].token) });
            continue;
          }
          // ON CONFLICT DO NOTHING keeps the transaction usable after a lost race (an errored-out transaction can
          // run no further statement); the loser reads the row it collided with for the earliest-free moment.
          const inserted = await this.#db.query<{ token: bigint }>(
            `INSERT INTO leases (key, lease_id, run_id, user_id, token, acquired_at, expires_at, released_at)
             VALUES ($1, $2, $3, $4, 1, $6, $5, NULL)
             ON CONFLICT (key) DO NOTHING RETURNING token`,
            [key, lease, input.holder.run, input.holder.user, until, now],
            tx,
          );
          if (inserted.rows.length === 0) {
            const busy = await this.#earliestFree(key, tx);
            const holder = await this.#takenBy(key, tx);
            throw new RefusedLease({ ...refusal('LEASE_UNAVAILABLE', `键 ${key} 上有未到期的占用`, `The lease key ${key} is held`), ...(busy === null ? {} : { earliestFree: busy }), ...(holder === null ? {} : { holder }) });
          }
          rows.push({ key, token: Number(inserted.rows[0].token) });
        }
        const token = Math.max(...rows.map((r) => r.token));
        await this.#appendAction(tx, 'acquire', lease, keys, input.holder, until?.toISOString() ?? null, token);
        const granted: AcquireOutcome = { ok: true, lease, keys, until: until?.toISOString() ?? null, token };
        return granted;
      })
      .catch((error: unknown): AcquireOutcome => {
        if (error instanceof RefusedLease) return error.outcome as AcquireOutcome;
        throw error;
      });
  }


  /** Ownership changes are serialized with acquisition so unregister cannot race a new holder. */
  async register(input: { prefix: string; declaredPrefix: string; owner: string; by: string; reason: string; admin?: boolean }): Promise<RegistrationOutcome> {
    const { prefix } = input;
    if (!KEY.test(prefix) || !prefix.endsWith('/') || !input.declaredPrefix.endsWith('/') ||
        !prefix.startsWith(input.declaredPrefix) || prefix === input.declaredPrefix) {
      return refusal('LEASE_UNAVAILABLE', '登记的键前缀须以 / 结尾，严格位于声明前缀下，不能等于声明前缀', 'The registered prefix must end with / and lie below the declared prefix');
    }
    if (!isId('usr', input.owner) || !input.reason.trim() || (!input.admin && input.owner !== input.by)) {
      return refusal('LEASE_UNAVAILABLE', '登记须写有效用户和理由，普通用户只能登记给自己', 'A registration needs a valid user and a reason, and a user who is not an administrator registers only in their own name');
    }
    // A claim by a non-administrator is asked of the guard first, outside the transaction: what it reads is not in the lease
    // tables. A guard that cannot answer refuses (unknown is not "free"): nobody takes a name on the strength of a failed look.
    if (!input.admin && this.#claimGuard !== undefined) {
      let reason: Reason | null;
      try {
        reason = await this.#claimGuard({ prefix, declaredPrefix: input.declaredPrefix, owner: input.owner, by: input.by });
      } catch {
        return refusal('LEASE_UNAVAILABLE', '现在检查不了这个前缀有没有别人的登记，没有登记；稍后再试', 'Whether somebody else has this prefix could not be checked now, so nothing was registered. Try again later');
      }
      if (reason !== null) return refusal('LEASE_UNAVAILABLE', reason.message, reason.english.message);
    }
    return this.#db.transaction(async tx => {
      await this.#ownershipLock(tx);
      const existing = await this.#db.query<{prefix:string;owner:string}>(
        'SELECT prefix, owner FROM lease_registrations WHERE starts_with(prefix,$1) OR starts_with($1,prefix) ORDER BY prefix', [prefix], tx);
      if (existing.rows.some(r => r.prefix !== prefix)) return refusal('LEASE_UNAVAILABLE', '登记前缀不能和已有登记互相包含', 'A registered prefix must not contain another one or lie in it');
      const previous = existing.rows[0]?.owner ?? null;
      if (previous && !input.admin) return refusal('LEASE_UNAVAILABLE', '这个前缀已经有主人', 'This prefix has an owner already');
      const now = await this.#nowIn(tx);
      await this.#db.query('INSERT INTO lease_registrations(prefix,owner,registered_at) VALUES($1,$2,$3) ON CONFLICT(prefix) DO UPDATE SET owner=excluded.owner, registered_at=excluded.registered_at', [prefix,input.owner,now],tx);
      await this.#registrationAction(tx, 'register', prefix, input.owner, previous, input.by, input.reason, now);
      return { ok: true, prefix, owner: input.owner };
    });
  }

  async unregister(input: { prefix: string; by: string; reason: string; admin?: boolean }): Promise<RegistrationOutcome> {
    if (!input.reason.trim()) return refusal('LEASE_UNAVAILABLE', '注销须写理由', 'Unregistering needs a reason');
    return this.#db.transaction(async tx => {
      await this.#ownershipLock(tx);
      const registered = await this.#db.query<{owner:string}>('SELECT owner FROM lease_registrations WHERE prefix=$1 FOR UPDATE',[input.prefix],tx);
      const owner = registered.rows[0]?.owner;
      if (!owner || (!input.admin && owner !== input.by)) return refusal('LEASE_UNAVAILABLE', '这个前缀不能由你注销', 'You may not unregister this prefix');
      const now = await this.#nowIn(tx);
      const held = await this.#db.query('SELECT 1 FROM leases WHERE starts_with(key,$1) AND released_at IS NULL AND (expires_at IS NULL OR expires_at>$2) LIMIT 1',[input.prefix,now],tx);
      if (held.rows.length) return refusal('LEASE_UNAVAILABLE', '这个前缀还有未释放的租约，先强制释放，或等它释放', 'A lease below this prefix is not released. Release it by force first, or wait until it is released');
      await this.#db.query('DELETE FROM lease_registrations WHERE prefix=$1',[input.prefix],tx);
      await this.#registrationAction(tx, 'unregister', input.prefix, owner, owner, input.by, input.reason, now);
      return { ok: true, prefix: input.prefix, owner };
    });
  }

  /** Trusted ownership rows; the run boundary strips owners that its viewer cannot see. */
  async registrations(prefix: string): Promise<Array<{ prefix: string; owner: string }>> {
    return (await this.#db.query<{prefix:string;owner:string}>('SELECT prefix,owner FROM lease_registrations WHERE starts_with(prefix,$1) ORDER BY prefix',[prefix])).rows;
  }

  private async registrationsForTransaction(tx: PgTransaction): Promise<Array<{prefix:string;owner:string}>> {
    return (await this.#db.query<{prefix:string;owner:string}>('SELECT prefix,owner FROM lease_registrations',[],tx)).rows;
  }

  /** Serialize reservation insertion and guarded release; never hold this lock across network I/O. */
  async withMutationLock<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.#db.transaction(async tx=>{await this.#ownershipLock(tx);return fn(tx);});
  }

  async #ownershipLock(tx: PgTransaction): Promise<void> {
    await this.#db.query("SELECT pg_advisory_xact_lock(hashtextextended('leases.registrations',0))", [], tx);
  }

  async #registrationAction(tx: PgTransaction, op: Extract<LeaseOp, 'register' | 'unregister'>, prefix: string, owner: string, previous: string | null, by: string, reason: string, now: Date): Promise<void> {
    const detail = LeaseRegistrationDetail.parse({ op, prefix, owner, previous_owner: previous, by, reason });
    const time = now.toISOString();
    const body: ActionBody = { action: 'lease', run: null, item: null, inputs: [prefix], component: 'leases@1',
      lease: null, started_at: time, ended_at: time, result: 'completed', error_code: null, acceptance: null, codes: [], detail };
    await this.#records.put<ActionBody>({kind:'action',schema:RECORD_SCHEMAS.action,provenance:'observed',created_at:time,body,
      index:[{key:'action.kind',value:'lease'},{key:'lease.prefix',value:prefix}]},tx);
  }

  /** Extends the lease of every key for its holder by ttlSeconds from the service's own clock, inside the cumulative cap. */
  async extend(input: { keys: string[]; holder: Holder; ttlSeconds: number; maxTtlSeconds?: number }): Promise<ChangeOutcome> {
    return this.#change(input.keys, input.holder, 'extend', input.ttlSeconds, input.maxTtlSeconds);
  }

  /** Releases the keys for their holder (D04 R[0]: delivery, cancel or expiry). */
  async release(input: { keys: string[]; holder: Holder }): Promise<ChangeOutcome> {
    return this.#change(input.keys, input.holder, 'release', 0, undefined);
  }

  /** An admin frees keys regardless of the holder, with a reason that lands in the action record. */
  async forceRelease(input: { keys: string[]; by: string; reason: string; owner?: string; guard?: () => Promise<void> }): Promise<ChangeOutcome> {
    if (!input.reason.trim()) return refusal('LEASE_UNAVAILABLE', '强制释放须写理由', 'A forced release needs a reason');
    return this.#db.transaction(async (tx) => {
      await this.#ownershipLock(tx);
      if (input.owner) {
        const registered = await this.registrationsForTransaction(tx);
        if (!input.keys.every(key=>registered.some(row=>row.owner===input.owner && key.startsWith(row.prefix)))) return refusal('LEASE_UNAVAILABLE', '这些键不在你登记的前缀下', 'These keys are not below a prefix that you registered');
      }
      // Rows are read FOR UPDATE so a concurrent extend of the same key waits, and every row is present.
      const rows = await this.#rowsLocked(input.keys, tx);
      // Only a row that still holds (unreleased, unexpired) may be force-released; a released or expired one answers
      // LEASE_NO_ROW, so a repeated release cannot succeed and cannot mint an action record.
      const now = await this.#nowIn(tx);
      const holding = rows.filter((row) => row.released_at === null && (row.expires_at === null || row.expires_at.getTime() > now.getTime()));
      if (holding.length !== new Set(input.keys).size || holding.length === 0) return refusal('LEASE_NO_ROW', '这些键上没有租约行', 'There is no lease on these keys');
      await input.guard?.();
      const lease = holding[0]!.lease_id;
      const holder: Holder = { user: holding[0]!.user_id, run: holding[0]!.run_id };
      const token = holding.reduce((max, row) => Math.max(max, Number(row.token)), 0) + 1;
      const until = holding[0]!.expires_at?.toISOString() ?? null;
      for (const key of input.keys) {
        await this.#db.query(`UPDATE leases SET released_at = $2, token = token + 1 WHERE key = $1 AND released_at IS NULL`, [key, now], tx);
      }
      await this.#appendAction(tx, 'force_release', lease, input.keys, holder, until, token, { by: input.by, reason: input.reason, previous_holders: holding.map(row=>({key:row.key,user:row.user_id,run:row.run_id})) });
      return { ok: true, lease, until, token };
    });
  }

  /** Active (unreleased, unexpired) lease rows currently held by `userId`. */
  async activeForUser(userId: string, tx?: Transaction): Promise<Array<{ key: string; lease: string; run: string; expires_at: string | null }>> {
    if (!isId('usr', userId)) return [];
    const now = tx === undefined ? await this.#now() : await this.#nowIn(tx as PgTransaction);
    const rows = await this.#db.query<Row>(
      `SELECT key, lease_id, run_id, expires_at FROM leases
       WHERE user_id = $1 AND released_at IS NULL AND (expires_at IS NULL OR expires_at > $2)
       ORDER BY key`,
      [userId, now],
      tx,
    );
    return rows.rows.map((row) => ({
      key: row.key,
      lease: row.lease_id,
      run: row.run_id,
      expires_at: row.expires_at?.toISOString() ?? null,
    }));
  }

  /** Atomically force-releases every active lease held by `userId` after `guard`, writing `force_release` action records. */
  async releaseForUser(input: {
    userId: string;
    by: string;
    reason: string;
    tx?: Transaction;
    guard?: (holding: Array<{ key: string; lease: string; run: string }>, tx: Transaction) => Promise<void>;
  }): Promise<{ released: number; keys: string[] }> {
    if (!input.reason.trim()) throw new Error('释放用户租约须写理由');
    if (!isId('usr', input.userId)) return { released: 0, keys: [] };
    return this.#db.transaction(async (tx) => {
      await this.#ownershipLock(tx);
      const now = await this.#nowIn(tx);
      const rows = await this.#db.query<Row>(
        `SELECT key, lease_id, run_id, user_id, token, acquired_at, expires_at, released_at
         FROM leases WHERE user_id = $1 AND released_at IS NULL ORDER BY key FOR UPDATE`,
        [input.userId],
        tx,
      );
      const holding = rows.rows.filter((row) => row.expires_at === null || row.expires_at.getTime() > now.getTime());
      await input.guard?.(holding.map((row) => ({ key: row.key, lease: row.lease_id, run: row.run_id })), tx);
      if (holding.length === 0) return { released: 0, keys: [] };
      const byLease = new Map<string, Row[]>();
      for (const row of holding) {
        await this.#db.query(`UPDATE leases SET released_at = $2, token = token + 1 WHERE key = $1 AND released_at IS NULL`, [row.key, now], tx);
        const list = byLease.get(row.lease_id) ?? [];
        list.push(row);
        byLease.set(row.lease_id, list);
      }
      for (const [lease, group] of byLease) {
        const groupKeys = group.map((row) => row.key);
        const holder: Holder = { user: input.userId, run: group[0]!.run_id };
        const token = group.reduce((max, row) => Math.max(max, Number(row.token)), 0) + 1;
        const until = group[0]!.expires_at?.toISOString() ?? null;
        await this.#appendAction(tx, 'force_release', lease, groupKeys, holder, until, token, {
          by: input.by,
          reason: input.reason,
          previous_holders: group.map((row) => ({ key: row.key, user: row.user_id, run: row.run_id })),
        });
      }
      return { released: holding.length, keys: holding.map((row) => row.key) };
    }, input.tx);
  }

  /** Lease prefixes registered to `owner`. */
  async ownedPrefixes(owner: string, tx?: Transaction): Promise<string[]> {
    if (!isId('usr', owner)) return [];
    const rows = await this.#db.query<{ prefix: string }>(
      'SELECT prefix FROM lease_registrations WHERE owner = $1 ORDER BY prefix',
      [owner],
      tx,
    );
    return rows.rows.map((row) => row.prefix);
  }

  /** Atomically transfers every registered lease prefix owned by `from` to `to`, recording registration actions. */
  async transferRegistrations(input: {
    from: string;
    to: string;
    by: string;
    reason: string;
    tx?: Transaction;
  }): Promise<string[]> {
    if (!input.reason.trim()) throw new Error('转移租约登记须写理由');
    if (!isId('usr', input.from) || !isId('usr', input.to) || input.from === input.to) return [];
    return this.#db.transaction(async (tx) => {
      await this.#ownershipLock(tx);
      const now = await this.#nowIn(tx);
      const rows = (
        await this.#db.query<{ prefix: string; owner: string }>(
          'SELECT prefix, owner FROM lease_registrations WHERE owner = $1 ORDER BY prefix FOR UPDATE',
          [input.from],
          tx,
        )
      ).rows;
      for (const row of rows) {
        await this.#db.query('UPDATE lease_registrations SET owner = $2 WHERE prefix = $1', [row.prefix, input.to], tx);
        await this.#registrationAction(tx, 'register', row.prefix, input.to, input.from, input.by, input.reason, now);
      }
      return rows.map((row) => row.prefix);
    }, input.tx);
  }

  /** The rows of the given keys as they stand (holder user and run, released, expiry), for the lineage check of
   * extend and release (the caller decides whether this run's user and lineage hold them). */
  async holders(keys: string[]): Promise<Array<{ key: string; user: string; run: string; released: boolean; expires_at: string | null }>> {
    const rows = await this.#db.query<Row & { released_at: Date | null }>(
      `SELECT key, user_id, run_id, expires_at, released_at FROM leases WHERE key = ANY($1)`,
      [[...keys].sort()],
    );
    return rows.rows.map((row) => ({ key: row.key, user: row.user_id, run: row.run_id, released: row.released_at !== null, expires_at: row.expires_at?.toISOString() ?? null }));
  }

  async holderSnapshot(keys: readonly string[], tx?: Transaction): Promise<HolderSnapshot[]> {
    const rows = await this.#db.query<Row>('SELECT key, lease_id, token, user_id, run_id, expires_at, released_at FROM leases WHERE key = ANY($1) ORDER BY key', [[...new Set(keys)].sort()],tx);
    return rows.rows.map(row => {
      const fencing = Number(row.token);
      if (!Number.isSafeInteger(fencing) || fencing < 1) throw new Error('租约围栏不能安全表示，请管理员检查');
      return { key: row.key, lease: row.lease_id, fencing, user: row.user_id, run: row.run_id, released: row.released_at !== null, expires_at: row.expires_at?.toISOString() ?? null };
    });
  }

  /** Active row facts; holder identities are trusted-only and filtered at the run boundary. */
  async view(prefix: string): Promise<{entries:Array<{key:string;since:string;until:string|null;run:string}>}>;
  async view(prefix: string, withHolder: true): Promise<{entries:Array<{key:string;since:string;until:string|null;run:string;user:string}>}>;
  async view(prefix: string, withHolder?: boolean): Promise<{entries:Array<{key:string;since:string;until:string|null;run:string;user?:string}>}> {
    const rows = await this.#db.query<Row>('SELECT key, acquired_at, expires_at, run_id, user_id FROM leases WHERE starts_with(key,$1) AND released_at IS NULL AND (expires_at IS NULL OR expires_at>$2) ORDER BY key',[prefix,await this.#now()]);
    return {entries:rows.rows.map(row=>({key:row.key,since:row.acquired_at.toISOString(),until:row.expires_at?.toISOString()??null,run:row.run_id,...(withHolder?{user:row.user_id}:{})}))};
  }

  /** Frees rows whose run record no longer exists and that were acquired over 60 seconds ago; returns how many. */
  async reclaimOrphans(): Promise<number> {
    return this.#db.transaction(async (tx) => {
      const now = await this.#nowIn(tx);
      const rows = await this.#db.query<Row>(
        `SELECT key, lease_id, run_id, user_id, token, acquired_at, expires_at, released_at FROM leases
         WHERE released_at IS NULL AND (expires_at IS NULL OR expires_at > $1) AND acquired_at < $1 - interval '60 seconds'
           AND NOT EXISTS (SELECT 1 FROM records r WHERE r.kind = 'run' AND ((r.body)::jsonb ->> 'run') = leases.run_id)`,
        [now],
        tx,
      );
      let reclaimed = 0;
      for (const row of rows.rows) {
        await this.#db.query(`UPDATE leases SET released_at = $2, token = token + 1 WHERE key = $1`, [row.key, now], tx);
        await this.#appendAction(tx, 'take_over', row.lease_id, [row.key], { user: row.user_id, run: row.run_id }, row.expires_at?.toISOString() ?? null, Number(row.token) + 1, { reason: '孤儿回收：行引用的运行不存在' });
        reclaimed++;
      }
      return reclaimed;
    });
  }

  /** The lease action records of a prefix, oldest first (the audit line B05 keeps). */
  async actionLog(prefix: string): Promise<Array<Record<string, unknown>>> {
    const out: Array<Record<string, unknown>> = [];
    let cursor: string | null = null;
    do {
      const page: Page<StoredRecord<ActionBody>> = await this.#records.list<ActionBody>({ kind: 'action', limit: 500, ...(cursor ? { cursor } : {}) });
      for (const record of page.items) {
        const body = record.body;
        if (body.action !== 'lease') continue;
        const keys = (body.detail?.keys as string[] | undefined) ?? [];
        if (!keys.some(key => key.startsWith(prefix)) && !(typeof body.detail?.prefix === 'string' && body.detail.prefix.startsWith(prefix))) continue;
        out.push({ ...(record.integrity_note?{integrity_note:record.integrity_note}:{}),...body.detail, op: body.detail.op, keys, lease: body.detail.lease, until: body.detail.until, token: body.detail.token, reason: body.detail.reason ?? null });
      }
      cursor = page.next;
    } while (cursor);
    return out;
  }

  // ---------------------------------------------------------------- internals

  /** The shared body of extend and release: rows locked FOR UPDATE, every update must affect its row, and the
   * service's own clock decides (no caller-supplied moment: a caller could lie a lease young again). */
  async #change(keys: string[], holder: Holder, op: Extract<LeaseOp, 'extend' | 'release'>, ttlSeconds: number, maxTtlSeconds: number | undefined): Promise<ChangeOutcome> {
    const ordered = [...keys].sort();
    return this.#db.transaction(async (tx) => {
      const now = await this.#nowIn(tx);
      const rows = await this.#rowsLocked(ordered, tx);
      if (rows.length === 0) return refusal('LEASE_NO_ROW', '这些键上没有租约行', 'There is no lease on these keys');
      const others = rows.find((row) => row.run_id !== holder.run || row.user_id !== holder.user);
      if (others !== undefined) return refusal('LEASE_UNAVAILABLE', `键 ${others.key} 由别的运行持有`, `The lease key ${others.key} is held by another run`);
      const expired = rows.find((row) => row.expires_at !== null && row.expires_at.getTime() <= now.getTime());
      if (expired !== undefined) return refusal('LEASE_EXPIRED', `键 ${expired.key} 的租约已过到期时刻`, `The lease on ${expired.key} has expired`);
      const released = rows.find((row) => row.released_at !== null);
      if (released !== undefined) return refusal('LEASE_EXPIRED', `键 ${released.key} 的租约已释放`, `The lease on ${released.key} is released`);
      const lease = rows[0]!.lease_id;
      const acquired = rows.reduce((max, row) => Math.max(max, row.acquired_at.getTime()), 0);
      let until = rows[0]!.expires_at?.toISOString() ?? null;
      let token = rows.reduce((max, row) => Math.max(max, Number(row.token)), 0);
      if (op === 'extend' && rows.some(row => row.expires_at === null)) return refusal('LEASE_TTL', '这个前缀的租约不到期，不用续', 'The leases of this prefix do not expire, so there is nothing to extend');
      if (op === 'extend') {
        // Never shorten: the end moves to the later of the current end and now + ttl (a shorter ttl is a no-op on the
        // moment; the token still grows and the action is still written). The cumulative cap is unchanged.
        const next = new Date(now.getTime() + ttlSeconds * 1000);
        const capMs = acquired + (maxTtlSeconds ?? 2_592_000) * 1000;
        if (next.getTime() > capMs) return refusal('LEASE_TTL', '续期超过累计上限', 'The extension goes beyond the total limit of the lease');
        until = next.getTime() > Date.parse(until!) ? next.toISOString() : until;
      }
      for (const key of ordered) {
        const changed = await this.#db.query(
          op === 'extend'
            ? `UPDATE leases SET expires_at = $2, token = token + 1 WHERE key = $1 AND run_id = $3 AND (expires_at IS NULL OR expires_at > $4) AND released_at IS NULL`
            : `UPDATE leases SET released_at = $2, token = token + 1 WHERE key = $1 AND run_id = $3 AND (expires_at IS NULL OR expires_at > $4) AND released_at IS NULL`,
          [key, op === 'extend' ? new Date(until!) : now, holder.run, now],
          tx,
        );
        if (changed.rowCount !== 1) {
          // The row was taken over or released between the lock and the update: nothing is written, not even an action record.
          return refusal(op === 'extend' ? 'LEASE_EXPIRED' : 'LEASE_UNAVAILABLE', `键 ${key} 的租约已不在持有之下`, `The lease on ${key} is not held any more`);
        }
        token += 1;
      }
      await this.#appendAction(tx, op, lease, ordered, holder, until, token);
      return { ok: true, lease, until, token };
    });
  }

  #validate(keys: string[], prefix: string, ttlSeconds: number | undefined, maxTtlSeconds: number | undefined): ({ ok: false; code: 'LEASE_PREFIX' | 'LEASE_TTL' } & Reason) | null {
    if (!keys.every((key) => KEY.test(key) && key.startsWith(prefix))) {
      return refusal('LEASE_PREFIX', `键不在声明的前缀 ${prefix} 下`, `A key is not below the declared prefix ${prefix}`);
    }
    if (maxTtlSeconds !== undefined && (!Number.isInteger(ttlSeconds) || ttlSeconds! <= 0 || ttlSeconds! > maxTtlSeconds)) {
      return refusal('LEASE_TTL', `期限要在 1 到 ${maxTtlSeconds} 秒之间`, `The duration must be 1 to ${maxTtlSeconds} seconds`);
    }
    return null;
  }

  async #nowIn(tx: PgTransaction): Promise<Date> {
    return this.#now(tx);
  }

  async #rowsLocked(keys: string[], tx: PgTransaction): Promise<Row[]> {
    const rows = await this.#db.query<Row>(
      `SELECT key, lease_id, run_id, user_id, token, acquired_at, expires_at, released_at FROM leases WHERE key = ANY($1) ORDER BY key FOR UPDATE`,
      [keys],
      tx,
    );
    return rows.rows;
  }

  async #takenBy(key: string, tx: PgTransaction): Promise<TakenBy | null> {
    const row = await this.#db.query<{ run_id: string; user_id: string; acquired_at: Date }>(`SELECT run_id, user_id, acquired_at FROM leases WHERE key = $1 AND released_at IS NULL`, [key], tx);
    const found = row.rows[0];
    return found === undefined ? null : { key, run: found.run_id, user: found.user_id, acquired_at: found.acquired_at.toISOString() };
  }

  async #earliestFree(key: string, tx: PgTransaction): Promise<string | null> {
    const row = await this.#db.query<{ expires_at: Date }>(`SELECT expires_at FROM leases WHERE key = $1 AND released_at IS NULL`, [key], tx);
    return row.rows[0]?.expires_at?.toISOString() ?? null;
  }

  async #appendAction(tx: PgTransaction, op: LeaseOp, lease: string, keys: string[], holder: Holder, until: string | null, token: number, extra: Record<string, unknown> = {}): Promise<void> {
    const detail = LeaseDetail.parse({ op, lease, keys, holder, until, token });
    const startedAt = new Date().toISOString();
    const body: ActionBody = {
      action: 'lease',
      run: holder.run,
      item: null,
      inputs: keys,
      component: 'leases@1',
      lease: { lease, fencing: token },
      started_at: startedAt,
      ended_at: startedAt,
      result: 'completed',
      error_code: null,
      acceptance: null,
      codes: [],
      detail: { ...(detail as unknown as Record<string, unknown>), ...extra },
    };
    await this.#records.put<ActionBody>({ kind: 'action', schema: RECORD_SCHEMAS.action, provenance: 'observed', created_at: startedAt, body,
      index: [{ key: 'action.kind', value: 'lease' }, { key: 'action.run', value: holder.run }, { key: 'lease.id', value: lease }] }, tx);
  }
}
