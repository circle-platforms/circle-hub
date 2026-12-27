export { exportConfigurationSnapshot, validateConfigurationSnapshot, restoreConfigurationSnapshot } from './configuration-snapshot.ts';
export type { ConfigurationSnapshot, ConfigurationClosure, ConfigurationObject, ConfigurationPackage, ConfigurationAuthentication } from './configuration-snapshot-types.ts';
import type { SecretCipherIdentity } from '../../contracts/src/variables.ts';
export { FULL_NAME_MAX, fullNameOf, type FullNameCheck } from './full-name.ts';
export { diagnoseRecordsSchema, currentRecordMigrations, type RecordsSchemaCompatibility, type RecordMigrationReceipt } from './schema-compatibility.ts';
export { PgTeams, type ShareTeamMatch, type Team, type TeamRow, type TeamMember, type TeamAssignments, type TeamDeletion, type Teams } from './teams.ts';
export { canUseEnvironment } from './environment-permissions.ts';
export { isAdmin, canSeeRun, memberCapabilities, type MemberCapabilities, type MemberCapabilitySources, type MemberPackCapability, type MemberConnectionCapability, type MemberEnvironmentCapability } from './permissions.ts';
export { RECORD_ACCESS, runOfRecord, mayReadRecord, type RecordVisibilityPorts } from './record-visibility.ts';
export { MIGRATIONS, openRecords, migrateRecords } from './index.ts';
export { SLOW_QUERY_MS, MAX_TRACE_STEPS, MAX_STATUS_LENGTH, installTraceSink, traceSinkInstalled, tracing, currentTrace, addUsage, startTrace, background, step, addEvent, updateTrace, setTraceStatus, withoutTrace, recordQuery, recordSourceRead, type Usage, type SpanRow, type TraceSink, type TraceOptions, type TraceFields } from './trace-usage.ts';
export { BACKGROUND_STEPS, TIMED_BACKGROUND_STEPS, STEP_NAMES, USAGE_NAMES, ACCOUNTED_USAGE, isUsageName, mcpStep, consoleStep, syncStep, commandStep, type BackgroundStep, type StepName, type UsageName } from './trace-names.ts';
export { createPool, Database, iso, normalizeTime, pageLimit, type Row, type PgTransaction } from './db.ts';
export {historyUsage,chargedBytes,safeBytes,forgetCapacityCharges,type CapacityHistory,type CapacityUsage} from './personal-capacity.ts';
export {INITIAL_PERSONAL_EPOCH,disclosedExistence,personalOwnerOf,recordExistence} from './personal-payloads.ts';
export {MAX_GENERATED_INPUTS,RECORD_COPY_ENVELOPE_BYTES,ordinaryUploaderOf} from './artifacts.ts';
import type {PgPersonalSync} from './personal-sync.ts';
import type {PgPersonalPayloads} from './personal-payloads.ts';
export type { SpaceIndexScope, SpaceIndexState, SpaceSearchDocument, SpaceSearchIndex, SpaceSearchPage, SpaceSearchRow, SpaceSearchScope } from './space-index.ts';
export { PRODUCT_QUOTA_PREFIX, pathKey } from './space-index.ts';
export type { MemberAssetHandover, MemberHandover, MemberHandoverItem, MemberLeaseHandover, MemberDeletionPreview } from './member-deletions.ts';
export {withReadScope,retireReadScope,readScopeValue,scopedRecordStore,memoReadPort,memoReadValue,memoReadCall} from './read-scope.ts';
export { knowledgeTokens } from './space-index.ts';
// Public surface of the records package (B01 B02 B04 B05 B08, R01, R02). Other packages code against this file only.
// Field names of stored bodies are snake_case like the contracts; enumerations come from the generated vocabulary.
import type {
  Acceptance,
  ActionKind,
  ActionResult,
  CallResult,
  PermissionKind,
  PermissionRole,
  ProducerKind,
  ProvenanceType,
  ReadTier,
  ShareAudience,
  TokenScope,
} from '../../contracts/generated/vocabulary.ts';
import type { RecordKind } from '../../contracts/generated/protocol.ts';
import type { HubConfig } from '../config/index.ts';

export type { HubConfig, DatabaseConfig, Limits } from '../config/index.ts';
export { MAX_RECORD_BYTES_CEILING } from '../config/index.ts';
export type { RecordKind } from '../../contracts/generated/protocol.ts';

export { RecordVariables, VariableError, secretForms, validateChangeReason } from './variables.ts';
export { MaskingRules, MaskingRuleError, MASKING_DICTIONARY_KEY, MASKING_REFRESH_MS, type MaskingState } from './masking.ts';
export { maskPlaceholder, isMaskableMediaType, compileMasking, MASKING_DICTIONARY_SCHEMA, type MaskingCount, type MaskingRule, type CompiledMasking } from '../../contracts/src/masking.ts';
export type { NamedVersion, VariableSnapshot, SecretWrite, SecretMaterial, PreparedSecrets } from './variables.ts';
export { recordIntegrityNotes, noteRecordIntegrity, type RecordIntegrityNote } from './integrity-notes.ts';
export { createRecordStore, verifiedBodyDigest, type StoreOptions } from './store.ts';
export { currentExecutorDefinition, currentProjection, storedProjectionRows, vocabularyRefusal } from './stored-shapes.ts';
export { parseStrictJson } from './strict-json.ts';
export { decodeCursor } from './db.ts';
export { canonicalize, canonicalBytes, canonicalByteLength, createCanonicalEncoder, CanonicalizationError } from './canonical.ts';
export { sha256Hex, digestOf, recordDigest, isSha256, SHA256_PATTERN } from './digest.ts';
export { newId, ulid, idTime, isId } from './ids.ts';
export { initialPassword, PASSWORD_POLICY_RULES, passwordPolicyProblem, validPassword } from './password.ts';
export type { VaultReadinessIssue } from './errors.ts';
export { RecordsError, IntegrityError, LimitError, AccessError, ConflictError, MigrationError, VaultError, VaultReadinessError } from './errors.ts';
export { scanContent, CONTENT_SCANNER } from './content-scan.ts';
export { scanForCredentials, scanDigest, CREDENTIAL_SCANNER, CREDENTIAL_FINDING_LIMIT, MAX_ADMIN_FINDINGS, CREDENTIAL_DETECTORS } from './scan.ts';
export { argumentDigest } from './calllog.ts';
export { textPreview, stripNul } from './text.ts';
export { maskedForDisplay, FileKeyProvider, FileVault } from './vault.ts';
export { sharedWith, runIsSharedWith, productionShareKey, productionShareBinding } from './authorizations.ts';
export { personalPackKey, personalPackGrants, mayUsePersonalPack } from './personal-packs.ts';
export { withRequestPermissions, withoutRequestReads, requestRead } from './request-permissions.ts';
export type { RequestPermissions } from './request-permissions.ts';
export { WHOLE_HUB, RECORD_SCHEMAS, SOURCE_ABSENCE_GENERATOR, SOURCE_PENDING_REVIEW_GENERATOR, artifactShareKey, scanAcceptanceKey } from './constants.ts';
/** The list() and find() cursor that continues after an append position (RecordStore.watermark or position). */
export { encodeCursor as cursorAfter } from './db.ts';
export { openAppendCursor, readAppended, type AppendCursor } from './append-cursor.ts';

// ---------------------------------------------------------------- identity

/** An authenticated Hub account (R01). Disabled accounts never authenticate. */
export interface Principal {
  id: string;
  name: string;
  role: PermissionRole;
}

export interface User extends Principal {
  deleted_at?: string | null;
  disabled: boolean;
  created_at: string;
  updated_at: string;
}

/** One snapshot of a user row after a change: who changed it and when (role changes are recorded this way). */
export interface UserChange {
  deleted_at?: string | null;
  password_changed?: true;
  user: string;
  name: string;
  role: PermissionRole;
  disabled: boolean;
  changed_by: string | null;
  changed_at: string;
}

/** A newly issued token. `token` is shown once and never stored; only its SHA-256 is. */
export interface IssuedToken {
  id: string;
  user: string;
  token: string;
  label: string;
  created_at: string;
  /** Set only for a token that ends by itself: a console session, or the token handed to the model. */
  expires_at?: string;
}

export interface TokenInfo {
  id: string;
  user: string;
  label: string;
  /** The registered client the token was issued to through the standard authorization; null for a token issued directly. */
  client: string | null;
  scope: readonly TokenScope[];
  created_at: string;
  created_by: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
}

/** A client that registered itself for the MCP standard authorization (RFC 7591): a Circle on one machine, say. */
export interface OAuthClient {
  id: string;
  /** The name the client gave, shown on the authorization page and as the label of its token. */
  name: string;
  redirect_uris: string[];
  created_at: string;
}

/** Result of checking an account name and password; only exact password match on a non-deleted disabled account surfaces `disabled`. */
export type PasswordCheck =
  | { status: 'ok'; user: User; revision: number; mustChange: boolean }
  | { status: 'disabled' }
  | { status: 'invalid' };

/** The first administrator's username when the installer, init-admin, user create or the setup page is given none. */
export const DEFAULT_ADMIN_NAME = 'admin';

export type PasswordVerifyResult =
  | { ok: true; user: User; revision: number; mustChange: boolean }
  | { ok: false; reason: 'invalid' | 'disabled' };

export interface Principals {
  bindExternalIdentity(by: Principal, issuer: string, subject: string): Promise<void>;
  unbindExternalIdentity(by: Principal, userId: string, issuer?: string): Promise<number>;
  externalIdentities(owner: string): Promise<readonly string[]>;
  externalSubject(owner: string, issuer: string): Promise<string | null>;
  externalMember(issuer: string, subject: string): Promise<User | null>;
  /** The external identities bound to this account, with when each was bound, oldest first. */
  externalIdentityBindings?(owner: string): Promise<{ issuer: string; bound_at: string }[]>;
  /**
   * The full names (姓名) of these accounts that have one, in one read; a deleted member's is left out. A full name is what the
   * member wrote on the console's personal settings: shown next to the user name, never used to sign in or to name him in records.
   */
  fullNames?(ids: readonly string[]): Promise<Map<string, string>>;
  /** The caller writes (or clears, with null) his own full name, as fullNameOf returned it; returns what is stored now. */
  setFullName?(by: Principal, fullName: string | null): Promise<string | null>;
  /** Creates the first admin and its token. Refused (ConflictError) once any admin exists. */
  bootstrapAdmin(name: string, credential?: { password: string; mustChange: boolean }): Promise<{ user: User; token: IssuedToken }>;
  createUser(by: Principal, name: string, role?: PermissionRole, credential?: { password: string; mustChange: boolean }): Promise<User>;
  /** Password material never leaves the principals boundary; only this state is public. */
  passwordState(userId: string): Promise<{ configured: boolean; mustChange: boolean; revision: number }>;
  verifyPassword(name: string, password: string): Promise<{ user: User; revision: number; mustChange: boolean } | null>;
  verifyPasswordDetailed?(name: string, password: string): Promise<PasswordVerifyResult>;
  checkPassword?(name: string, password: string): Promise<PasswordCheck>;
  /** A bounded console credential, hidden from Circle device listings. Refused after a concurrent password change. */
  openConsoleSession(userId: string, revision: number): Promise<IssuedToken | null>;
  /** Direct member access token issued via Circle plugin sign-in (revoked on password change or reset). */
  issuePluginToken?(userId: string, revision: number, label?: string): Promise<IssuedToken | null>;
  resetPassword(by: Principal, userId: string): Promise<string>;
  changePassword(by: Principal, current: string, next: string): Promise<boolean>;
  setRole(by: Principal, userId: string, role: PermissionRole): Promise<User>;
  setDisabled(by: Principal, userId: string, disabled: boolean, options?: { beforeDisable?: (target: User, tx: Transaction) => Promise<void> }): Promise<User>;
  /**
   * Admins rename an account, a disabled one included: same name rules as createUser. Refused (ConflictError) for a deleted
   * member, an unchanged name and a name a live account holds (a deleted member's name is free, as for createUser).
   * Records name accounts by id, so only what is shown and what login and `--as` accept change.
   */
  rename(by: Principal, userId: string, name: string): Promise<User>;
  /** Recheck the actor and personal owners, holding shared user-row locks until this transaction ends. */
  lockActive(by: Principal, tx: Transaction, owners?: readonly string[]): Promise<Principal>;
  get(userId: string): Promise<User | null>;
  findByName(name: string): Promise<User | null>;
  list(): Promise<User[]>;
  /** These accounts in one read, for a page that names a few of them; an id that is none is left out. */
  some(ids: readonly string[]): Promise<User[]>;
  history(userId: string): Promise<UserChange[]>;
  /** Admins issue tokens for anyone; a user only for themselves. `client` is the registered client it goes to, if any. */
  issueToken(by: Principal, userId: string, label?: string, client?: string, scope?: readonly TokenScope[]): Promise<IssuedToken>;
  /**
   * The caller's own token for the model (R01 R[16]): his rights, labelled as such, ending MODEL_TOKEN_MS after it was issued.
   * `calledWith` is the id of the token the call came with: when it is not live where the new one is written, nothing is issued.
   */
  issueModelToken?(by: Principal, client: string | null, calledWith?: string): Promise<IssuedToken>;
  /**
   * Admins revoke any token; a user only their own. False when the token does not exist or was already revoked. Revoking a token
   * that is neither a console session nor itself a token handed to the model also ends every live token handed to the model for the
   * account (R01 R[16]): the table does not say for which token each was minted, so the next start_run hands out a new one.
   */
  revokeToken(by: Principal, tokenId: string): Promise<boolean>;
  /** Revokes the live token with this value (RFC 7009: whoever holds a token may revoke it), with the same effect as revokeToken. False when there is none. */
  revokeTokenValue(token: string): Promise<boolean>;
  /** The account's tokens, newest first; console sessions and tokens past their end are not listed (an expired token is not a client). */
  tokens(userId: string): Promise<TokenInfo[]>;
  /** Same public metadata and ordering as tokens; console-session credentials remain excluded. */
  tokensMany?(userIds:readonly string[]):Promise<Map<string,TokenInfo[]>>;
  /** Whether an access token is live now (not revoked or expired, its account enabled), read without recording a use of it. */
  tokenIsLive?(authorization:string|null|undefined):Promise<boolean>;
  /** Registers a client; refused (LimitError) while too many registered in the last minutes. */
  registerClient(name: string, redirectUris: readonly string[]): Promise<OAuthClient>;
  client(clientId: string): Promise<OAuthClient | null>;
  clientsMany?(clientIds:readonly string[]):Promise<Map<string,OAuthClient>>;
  /** Live access Bearer only, excluding console sessions; metadata comes from the server's token binding. */
  authenticateAccessToken?(authorization:string|null|undefined):Promise<{principal:Principal;token_id:string;client_id:string|null;scope?:readonly TokenScope[];model?:boolean}|null>;
  authenticateConsoleSession?(authorization:string|null|undefined):Promise<Principal|null>;
  /** Internal authentication also supports the console's bounded password-session credential. */
  authenticate(authorization: string | null | undefined): Promise<Principal | null>;
  /** Like authenticate, with the server token that authenticated (console sessions included). */
  identify?(authorization:string|null|undefined):Promise<{principal:Principal;token_id:string;client_id:string|null;scope?:readonly TokenScope[]}|null>;
}

// ---------------------------------------------------------------- records

/** Opaque handle from RecordStore.withTransaction; pass it back to take part in the same transaction. */
export interface Transaction {
  readonly transactionId: number;
}

export interface IndexEntry {
  /** Namespaced by the writer, for example `artifact.sha256` or `run.user`: `^[a-z][a-z0-9_.-]{0,99}$`. */
  key: string;
  /** At most 1000 bytes of UTF-8 (a btree row holds 2704 bytes), well-formed, no NUL. */
  value: string;
}

export interface RecordInput<B = unknown> {
  /** Internal personal-space storage scope; never supplied by a model input. */
  personalOwner?:string;
  /** Internal non-sync ownership; never serialized into source bodies. */
  accountOwned?:boolean;
  kind: RecordKind;
  /**
   * `name@major` as contracts SchemaId (`^[a-z][a-z0-9_-]*@(0|[1-9][0-9]*)$`: lowercase letters, digits, `_` and `-`, no
   * leading-zero major), for example `source_artifact@1`, `check-outcome@1` or `run-summary@1`. Checked on put and on every read.
   */
  schema: string;
  provenance: ProvenanceType;
  body: B;
  /** ISO 8601 UTC with milliseconds (`Date.prototype.toISOString`). Defaults to now; give it to make a put repeatable. */
  created_at?: string;
  index?: IndexEntry[];
  /** Atomic first-writer key within this record kind. A duplicate returns the original verified record, unchanged. */
  unique_key?: string;
}

/** A stored record (contracts RecordEnvelope). Its digest is verified every time it is read. */
export interface StoredRecord<B = unknown> {
  /** Unsealed read diagnostic; never part of the historical body or digest. */
  integrity_note?: string;
  id: string;
  kind: RecordKind;
  schema: string;
  digest: string;
  provenance: ProvenanceType;
  created_at: string;
  /**
   * The body in the current vocabulary. A record written before model 97 is converted when it is read (decision 206, one
   * module: contracts/src/stored-vocabulary.ts); its stored bytes and digest stay as they were written.
   */
  body: B;
  /**
   * The body exactly as stored, present only when `body` is the conversion of an older one. What a digest was computed over
   * (the references of `rec:`) is this, never `body`.
   */
  stored_body?: unknown;
}

export interface PutResult<B = unknown> extends StoredRecord<B> {
  /** False when a record with the same digest already existed (the put was idempotent). */
  created: boolean;
}

export interface Page<T> {
  items: T[];
  /** Cursor for the next page, or null when this page is the last. */
  next: string | null;
}

export interface PageQuery {
  /** 1 to 500, default 50. */
  limit?: number;
  cursor?: string | null;
  /** Default false: oldest first, in insertion order. */
  newestFirst?: boolean;
}

export interface FindQuery extends PageQuery {
  key: string;
  value: string;
  kind?: RecordKind;
}

export interface ListQuery extends PageQuery {
  kind: RecordKind;
}

/** A position in a batched index scan. Several index values may name the same record. */
export interface IndexedCursor { sequence: number; value: string }
export interface IndexedRecord<B = unknown> { value: string; position: number; record: StoredRecord<B> }
export interface IndexedQuery {
  key: string;
  values: readonly string[];
  kind?: RecordKind;
  through: number;
  limit?: number;
  cursor?: IndexedCursor | null;
}

/**
 * The append log as one snapshot saw it: its newest position, and which writing transactions were open then. Positions are
 * handed out before commit, so a transaction can still commit below a position already read. `oldest` is the oldest open
 * transaction and `next` an id below which no transaction can still start. A writer has its id before its position, so once a
 * later horizon's `oldest` has reached this `next`, every transaction that held a position at or below this `position` has
 * ended. Followers use readAppended, which applies that rule.
 */
export interface AppendHorizon { position: number; oldest: number; next: number }
/** Records appended after `after`, through `through`: their entries under `keys`, and a keyless row for each record of `kinds`. */
export interface AppendedQuery { after: number; through: number; keys: readonly string[]; kinds?: readonly RecordKind[] }
/** One index entry of an appended record; `key` and `value` are null for a record of an asked kind with none of the asked keys. */
export interface AppendedEntry { position: number; digest: string; kind: RecordKind; key: string | null; value: string | null }

export interface RecordStore {
  /** Knowledge candidate timestamps, optionally restricted to matching space headers and the reader’s sync-private visibility; callers authorize snapshot rows and verify selected bodies before display. */
  entryCandidates?(query:{digests:readonly string[];spaces?:readonly string[];reader?:string;offset:number;limit:number},tx?:Transaction):Promise<{items:{index:number;at:string}[];total:number}>;
  entryTimes?(digests:readonly string[],tx?:Transaction):Promise<Map<string,string>>;
  countIndexedBatch?(queries:readonly {index:readonly IndexEntry[];kind?:RecordKind;since?:string;cap?:number}[],tx?:Transaction):Promise<{count:number;capped:boolean}[]>;
  /** Native batches of the existing indexed page operation, preserving each query's cursor/order and verification. */
  findBatch?<B=unknown>(queries:readonly FindQuery[],tx?:Transaction):Promise<Page<StoredRecord<B>>[]>;
  /** Descending (started_at,run) candidates, before engine visibility checks; malformed headers stay available for engine diagnosis/fallback, never an authorization decision. */
  runCandidates?<B=unknown>(query:{after?:readonly [string,string];pack?:string;limit:number},tx?:Transaction):Promise<StoredRecord<B>[]>;
  /** Internal append-log position; never part of a record digest. Snapshot horizons may contain gaps. */
  position?(digest:string,tx?:Transaction):Promise<number|null>;
  watermark?(tx?:Transaction):Promise<number>;
  getByKey<B = unknown>(kind: RecordKind, key: string, tx?: Transaction): Promise<StoredRecord<B> | null>;

  /** Holds a typed business-key advisory lock until the given transaction commits or rolls back. */
  lock(key: string, tx: Transaction): Promise<void>;
  /** Session lock that dies with the connection. Null means a live holder already has this key. */
  tryHold(key: string): Promise<(() => Promise<void>) | null>;
  /** Appends a record; an identical digest returns the existing record with `created: false`. */
  put<B>(input: RecordInput<B>, tx?: Transaction): Promise<PutResult<B>>;
  get<B = unknown>(digest: string, tx?: Transaction): Promise<StoredRecord<B> | null>;
  /** Verified envelope/body text for streaming consumers; the consumer must validate JSON syntax and its body schema. */
  getText(digest: string, tx?: Transaction): Promise<(Omit<StoredRecord, 'body'> & { bodyText: string ;}) | null>;
  getTexts(digests: readonly string[], tx?: Transaction): Promise<Map<string, Omit<StoredRecord, 'body'> & { bodyText: string ;}>>;
  /** Batched verified reads; missing/invalid digests are absent from the map. */
  getMany<B = unknown>(digests: readonly string[], tx?: Transaction): Promise<Map<string, StoredRecord<B>>>;
  /** All indexed records for these values in insertion order, in one query (no per-value query or truncation). */
  findMany<B = unknown>(query: {key: string; values: readonly string[]; kind?: RecordKind}, tx?: Transaction): Promise<StoredRecord<B>[]>;
  /**
   * Distinct records indexed under any of the (key, value) pairs, of `kind`, created at or after `since`, counted up to
   * `cap` (`capped` when at least that many): one query that reads no record body. At most 1000 pairs.
   */
  countIndexed?(query: { index: readonly IndexEntry[]; kind?: RecordKind; since?: string; cap?: number }, tx?: Transaction): Promise<{ count: number; capped: boolean }>;
  /** The size of the Hub's database on disk, in bytes (pg_database_size), for the Hub's state page. */
  databaseSize?(): Promise<number>;
  /**
   * Adds index entries to a stored record (the index is derived and append-only; the record and its digest do not change):
   * the entries it already has are kept, and a record holds at most 200. The number added; 0 for a record that is not stored.
   */
  addIndex?(digest: string, entries: readonly IndexEntry[], tx?: Transaction): Promise<number>;
  /**
   * The records of `kind` that nothing has settled, verified, in insertion order: those indexed under `key` with one of
   * `values`, or every record of the kind when no key is given. A record is settled when the newest record indexed under
   * `closing` with the record's digest as its value is also indexed under `settled` with that digest. The index entries
   * decide, so the body of a settled record is not read; a closing record stored without the `settled` entry leaves its
   * record in the answer, for the caller to read what closed it.
   */
  findUnsettled?<B = unknown>(query: { kind: RecordKind; key?: string; values?: readonly string[]; closing: string; closingKind?: RecordKind; settled: string }, tx?: Transaction): Promise<StoredRecord<B>[]>;
  /**
   * The records of `kind` indexed under `key` with one of `values` that carry no index entry under `lacking`, verified, in
   * insertion order. The index entries decide which are read: a caller marks at writing the records a listing never needs,
   * and one stored without the mark is read and looked at, so the answer does not depend on the mark being complete. `limit`: the oldest so many.
   */
  findLacking?<B = unknown>(query: { kind: RecordKind; key: string; values: readonly string[]; lacking: string; limit?: number }, tx?: Transaction): Promise<StoredRecord<B>[]>;
  /** Oldest matching record per index value, verified, in one query; equivalent to find({limit:1}) per value. */
  findFirstMany<B = unknown>(query: { key: string; values: readonly string[]; kind?: RecordKind ;}, tx?: Transaction): Promise<Map<string, StoredRecord<B>>>;
  /** The digests find would answer, page for page and with the same cursor, in a query that reads no record body. */
  findDigests?(query: FindQuery, tx?: Transaction): Promise<Page<string>>;
  /** Batch equivalent of `findDigests`, returning one digest page per query without reading bodies. */
  findDigestsBatch?(queries: readonly FindQuery[], tx?: Transaction): Promise<Page<string>[]>;
  /** The digests findFirstMany would answer, in one query that reads no record body. */
  firstDigests(query: { key: string; values: readonly string[]; kind?: RecordKind ;}, tx?: Transaction): Promise<Map<string, string>>;
  /**
   * The distinct values that records of `kind` are indexed under at `key`, in no order, in one query that reads no record body. `values` asks for
   * those among them only, `beside` for those of records that carry this entry as well. The index is derived: it says what to look at, and a verified
   * read decides.
   */
  indexValues(query: { kind: RecordKind; key: string; values?: readonly string[]; beside?: IndexEntry }, tx?: Transaction): Promise<string[]>;
  /** Bounded index scan retaining each matching value and the record's append position. */
  findIndexed?<B = unknown>(query: IndexedQuery, tx?: Transaction): Promise<{ items: IndexedRecord<B>[]; next: IndexedCursor | null }>;
  /** The newest append position and the transactions open as this snapshot saw them. Read on its own: it takes a transaction id. */
  appendHorizon?(): Promise<AppendHorizon>;
  /**
   * What the log holds between two positions, oldest first, in one query that reads no record body: it costs what was appended
   * in that range, however much came before. Rows are a selection hint only; act on a record through a verified read.
   */
  appended?(query: AppendedQuery, tx?: Transaction): Promise<AppendedEntry[]>;
  getById<B = unknown>(id: string, tx?: Transaction): Promise<StoredRecord<B> | null>;
  find<B = unknown>(query: FindQuery, tx?: Transaction): Promise<Page<StoredRecord<B>>>;
  list<B = unknown>(query: ListQuery, tx?: Transaction): Promise<Page<StoredRecord<B>>>;
  /** Runs `fn` in one transaction; with `outer`, joins that transaction instead of opening a new one. */
  withTransaction<T>(fn: (tx: Transaction) => Promise<T>, outer?: Transaction): Promise<T>;
}

// ---------------------------------------------------------------- objects

export interface ObjectInfo {
  sha256: string;
  size: number;
  /** Media type given when the bytes were first stored; the source artifact record is authoritative. */
  media_type: string;
  created_at: string;
}

/** Immutable content-addressed bytes. Personal originals use removable account/epoch-scoped payloads. */
export interface ObjectStore {
  /** `maxBytes` raises the store's own limit for this one object: only the copy of a record a run reads is put with it. */
  put(bytes: Uint8Array, mediaType: string, tx?:Transaction, personalOwner?:string, accountOwned?:boolean, maxBytes?:number): Promise<ObjectInfo & { created: boolean }>;
  /**
   * Null when absent. Throws IntegrityError when the stored bytes no longer hash to their name or when a registered object's
   * file is missing. No read-tier check: for trusted callers; readers go through Artifacts.source().
   */
  get(sha256: string,tx?:Transaction): Promise<Uint8Array | null>;
  stat(sha256: string,tx?:Transaction): Promise<ObjectInfo | null>;
  has(sha256: string): Promise<boolean>;
}

// ---------------------------------------------------------------- source artifacts (B02)

/**
 * Where the bytes came from (B02 F[1]); exactly one member is present.
 * read: a read action on an external object `system:type:id@revision`; upload: an upload (session observed from the
 * request header, message id declared by the client); generated: a generator run over input references.
 */
export type ArtifactOrigin =
  | { read: { object: string; resource?: string | null; action?: string | null } }
  | { upload: { session: string | null; message?: string | null } }
  | { generated: { generator: string; inputs: string[]; read_back?: string | null } };

/** B02 F[2]: the observed Hub account, and an author name that is only declared (file metadata or what the uploader said). */
export interface ArtifactAuthor {
  user: string | null;
  declared?: string | null;
}

/**
 * Who may read (B02 R[3], R02). `readers` are named accounts (uploader, the person whose own credential read it);
 * `admins` lets admins read; `packs` lets every user who may use one of the packs read; `shareable` lets an admin
 * share this record further (B04 share, object `artifactShareKey(record)`). Connector reads are never shareable, and only
 * what admins may read can be shared. At most 64 readers and 64 packs.
 */
export interface Visibility {
  readers: string[];
  admins: boolean;
  packs: string[];
  shareable: boolean;
}

export interface CredentialFinding {
  /** Detector id from CREDENTIAL_DETECTORS (pending a contracts vocabulary axis for credential kinds; see the README). */
  detector: string;
  /** Byte offset in the original bytes; for a hit inside an escaped quoted string, the offset of its opening quote. */
  offset: number;
  /** 1-based line and column (column in characters of the decoded text the hit was found in). */
  line: number;
  column: number;
}

/**
 * An admin's acceptance that the findings of a scan are no credentials (for example example URLs in a product manual):
 * the resource configuration `scanAcceptanceKey(sha256)` bound to `scanDigest(scan)` (B04; README decision 18). No new
 * one is made since decision 161; those recorded before are still honoured when the records they cover are read.
 */
export interface ScanAcceptance {
  /** User id of the admin who decided. */
  by: string;
  /** When the decision was made (its `decided_at`). */
  at: string;
  /** Digest of the authorization record (the resource configuration) that covers this scan. */
  authorization: string;
}

/** Safe proof: references to source bytes, their deciding records and the admin decisions, never finding text or hashes. */
export interface DerivedScanAcceptance {
  /** Target scan identity: metadata digest only, never a hash of matched text. Older receipts bind it through their record. */
  scanner?: string;
  scan_digest?: string;
  sources: Array<{ sha256: string; record: string; acceptances: ScanAcceptance[] }>;
}
export type EffectiveScanAcceptance =
  | { kind: 'direct'; acceptance: ScanAcceptance }
  | { kind: 'derived'; acceptance: DerivedScanAcceptance };
/** Opaque, operation-scoped matcher. Exact source matches stay inside records and are never returned. */
export interface DerivedCoverage {
  assess(bytes: Uint8Array): {scan: CredentialScan; derived: DerivedScanAcceptance | null};
}
export type DerivedCoverageInput = Omit<DerivedScanInput, 'bytes'>;
export interface DerivedScanInput {
  bytes: Uint8Array;
  origin: ArtifactOrigin;
  author: ArtifactAuthor;
  /** Only actual inputs may be offered; records verifies origin links, provenance and current acceptances. */
  derivedSources: readonly string[];
}

/** Scan conclusion: positions and detector ids only, never the matched text. */
export interface CredentialScan {
  scanner: string;
  /** False when the bytes are not text the scanner can read (compressed or image containers, other binary): no conclusion. */
  inspected: boolean;
  /** True only when the bytes were inspected and nothing was found. A credential hit is `findings.length > 0`. */
  clean: boolean;
  findings: CredentialFinding[];
  /** True when more findings existed than were kept. Truncated evidence alone cannot establish acceptance; an administrator may rescan all findings by detector class. */
  truncated: boolean;
  /**
   * Present only on a read or generated artifact the Hub read or made (no person as author), stored while an admin's
   * acceptance covered exactly these bytes and this finding set; the findings stay as found. Reads check again that the
   * acceptance is still in force (README decision 18).
   */
  accepted?: ScanAcceptance;
  /** The accepted sources that covered all findings at ingest; revalidated at every read. */
  derived?: DerivedScanAcceptance;
}

/** Body of a `source_artifact@1` record. */
export interface SourceArtifactBody {
  /** Present on personal knowledge captures; separates their storage scope from independent pack captures. */
  personal_scope?:{owner:string;epoch:string};
  sha256: string;
  size: number;
  media_type: string;
  name: string | null;
  origin: ArtifactOrigin;
  author: ArtifactAuthor;
  captured_at: string;
  /** True only when the client explicitly supplied captured_at for this upload; absent on historical records. */
  captured_at_declared?: boolean;
  provenance_type: ProvenanceType;
  read_tier: ReadTier;
  /** Requested policy before credential holding; absent on historical records. */
  requested_read_tier?: ReadTier;
  visibility: Visibility;
  scan: CredentialScan;
  /**
   * Present only on an answer of a business system in which the masking dictionary replaced something (B02 R[11]): the
   * bytes of this record are the replaced text, never what the system sent. `dictionary` is the digest of the dictionary
   * in force; `rules` says which rules matched and how often, never what they matched.
   */
  masking?: ArtifactMasking;
}
export interface ArtifactMasking { dictionary: string; rules: Array<{ rule: string; count: number }> }

export type SourceArtifact = StoredRecord<SourceArtifactBody>;

export interface IngestInput {
  /**
   * The bytes are the copy of a record this Hub stores, made for a run that reads the record as an input: bounded by the record
   * limit (and the few fields around the body), not by the upload limit. Never serialized into a source body.
   */
  recordCopy?:boolean;
  /**
   * The bytes are an answer of a business system, read under the limit its route declares (the contract allows a route at most
   * 256 MiB): they are stored up to that limit, not up to the upload limit, which is the one for what a client sends. Only an
   * origin `read` carries it; on any other origin it is ignored. Never serialized into a source body.
   */
  answerLimit?:number;
  /** Internal scope for personal original imports. */
  personalOwner?:string;
  /** Internal non-sync ownership; never serialized into source bodies. */
  accountOwned?:boolean;
  /** An opaque matcher prepared for exactly this origin/author; revalidated before admission. */
  derivedCoverage?: DerivedCoverage;
  /** Source byte digests for a Hub-generated derivative; never a global pool of accepted text. */
  derivedSources?: readonly string[];
  bytes: Uint8Array;
  mediaType: string;
  origin: ArtifactOrigin;
  author: ArtifactAuthor;
  provenanceType: ProvenanceType;
  visibility: Visibility;
  /**
   * Default model_readable. Content is not scanned for credentials (decisions 154 and 161), so the tier asked for is the
   * tier stored; an answer echoing a credential the Hub sent is held by the connector (B02 R[6]). Records an older Hub
   * held under credential-scan@3 keep their tier, and an acceptance recorded for one of them before is still honoured.
   */
  readTier?: ReadTier;
  name?: string | null;
  capturedAt?: string;
  /** Run the upload or generation belongs to, recorded on the refusal action when an upload is refused. */
  run?: string | null;
  /** What the masking dictionary replaced in these bytes before they were handed over; only a read of a business system passes it. */
  masking?: ArtifactMasking;
}

export interface ArtifactText {
  artifact: SourceArtifact;
  /** False when the read tier does not let a model read the text; `note` then says why. */
  readable: boolean;
  text?: string;
  truncated: boolean;
  note?: string;
}

/** A by-reference read of stored bytes for one reader (the shape hub/refs' SourceReader asks for, plus the deciding record). */
export interface ArtifactSource {
  /** Current coverage, rechecked for this record; the immutable stored scan remains historical. */
  acceptance?: EffectiveScanAcceptance;
  /** The record that decides for this reader (same rule as text() and readable()). */
  artifact: SourceArtifact;
  sha256: string;
  size: number;
  mediaType: string;
  /**
   * Effective tier. A record made under the content scan reads at its stored tier. A record an older Hub scanned with the
   * detectors is retain_only while the newest of those scans of its bytes found something that no acceptance recorded
   * before covers (decision 161: a later read of the bytes changes neither).
   */
  readTier: ReadTier;
  /** The verified original, or null when the tier withholds it from this consumer; `note` then says why. */
  bytes: Uint8Array | null;
  note?: string;
}


export interface Artifacts {
  /** Capture the reader's direct and pack-audience permissions for one request. */
  capturePermissionSnapshot?(principal: Principal, tx?: Transaction): Promise<import('./request-permissions.ts').RequestPermissions>;
  /**
   * Stores the bytes and a source_artifact record. Nothing is refused, held or covered for looking like a credential
   * (decisions 154 and 161): the scan written into the record is the content scan (credential-scan@4), which looks for
   * nothing. Repeating the same ingest (same bytes, origin, author, visibility, tier, name, masking) returns the existing
   * record. Every check runs before any byte is written. An optional transaction is supported for uploads, including
   * object registration.
   */
  ingest(input: IngestInput,tx?:Transaction): Promise<SourceArtifact>;
  /** Consumes whole transferable buffers by detaching every caller alias; other buffers are snapshotted. Do not reuse the input. */
  ingestTransferred(input: IngestInput): Promise<SourceArtifact>;
  /** In-memory check for Hub-generated parts (for example entries of a view). No bytes or finding text are persisted or returned. */
  /** Resolve and verify the entire input graph once, select current accepted sources in bulk and scan only those bytes once. */
  prepareDerived(input: DerivedCoverageInput): Promise<DerivedCoverage>;
  /** Every source_artifact record of these bytes, oldest first. No access check: for trusted callers only. */
  records(sha256: string): Promise<SourceArtifact[]>;
  /** B02 R[3] for one record; a request uses its initial reader permissions, otherwise current permissions. */
  canRead(principal: Principal, artifact: SourceArtifact): Promise<boolean>;
  /**
   * The record of these bytes that decides for this reader (README decision 6): the newest record the reader may read,
   * except that a record another person supplied (their upload, or a record with them as author) never outranks one the
   * Hub read or made or one of the reader's own; it decides only when the reader may read nothing else of these bytes.
   * Absent and forbidden: null. text() and source() use the same record unless they are pinned to one (`record`).
   */
  readable(principal: Principal, sha256: string): Promise<SourceArtifact | null>;
  /**
   * Tier-aware read by reference (B02 F[5], R[4]): null when absent or forbidden; the bytes only when the effective tier
   * allows them to this consumer (default model): model_readable to anyone, function_bytes_only to `function` only,
   * retain_only (a record held before, decision 161, or an echo of the Hub's own credential) to no one. Throws IntegrityError when a recorded
   * object's bytes are missing. `record` (the digest of one source_artifact record of these bytes, for example the record a
   * connector read returned) pins the read: that record decides instead of the rule of readable(), or null when it is not
   * a record of these bytes or the reader may not read it; the credential rule applies to it all the same.
   */
  source(principal: Principal, sha256: string, options?: { consumer?: ProducerKind; record?: string }): Promise<ArtifactSource | null>;
  /** Exact ordinary upload owned by this account and not registered as a personal-space original. */
  mayDeclareUpload(principal:Principal,artifact:string):Promise<boolean>;
  /** Permission-only counterpart; never reads or reparses the source bytes. Prospective snapshots are engine-only. */
  canReadForRun(principal:Principal,sha256:string,run:string,options?:{record?:string;pending?:import('../../contracts/src/run.ts').RunRecord}):Promise<boolean>;
  /** Generated, team-read or explicitly declared run-bound evidence only; verifies run visibility and current read tier without changing source ACLs. */
  sourceForRun(principal: Principal, sha256: string, run: string, options?: { consumer?: ProducerKind; record?:string;pending?:import('../../contracts/src/run.ts').RunRecord }): Promise<ArtifactSource | null>;
  /**
   * Verified bytes whatever the read tier, for trusted maintenance only: backup verification and re-scanning with a newer
   * scanner. Never for pack functions, parsers, projections or anything whose output can reach a model or a reader.
   */
  trustedBytes(sha256: string): Promise<Uint8Array | null>;
  /** Text for a reader: null when absent or forbidden; NUL stripped; the stored bytes are untouched. `record` pins it as for source(). */
  text(principal: Principal, sha256: string, options?: { maxBytes?: number; record?: string }): Promise<ArtifactText | null>;
  /** Marks uploaded/read source_artifact digests of a private member run inaccessible to unshared admins. */
  markPrivateMember?(owner: string, runId: string, artifactDigests: readonly string[], at: string, tx?: Transaction): Promise<void>;
  /** True when this source_artifact digest is registered in `private_member_artifacts`. */
  isPrivateMemberArtifact?(digest: string): Promise<boolean>;
}

// ---------------------------------------------------------------- vault

/** Supplies the 32-byte vault key. The platform provides the deployment's key file (hubKeyProvider); tests use FileKeyProvider. */
export interface KeyProvider {
  /** Throws VaultError when no key exists. Never creates one. */
  getKey(): Promise<Uint8Array>;
  /** Creates a key when none exists; refuses to replace an existing one. */
  initKey?(): Promise<void>;
}

/** Counts only: never exposes a key, entry name, value or filesystem error. */
export interface VaultVerification {
  checked: number;
  failed: number;
  /** No entry could be verified or a required verification fact was unavailable. */
  unknown: boolean;
  /** Separate counts per named secret, when the scan encountered named ciphertext or metadata. */
  named?: { matched: number; failed: number };
}

export type VaultSecretMetadata = import('../../contracts/src/variables.ts').SecretRecord;
export interface VaultSecretMaterial extends SecretCipherIdentity {
  metadata: VaultSecretMetadata;
  value: string;
}
export interface VaultArchiveEntry {
  readonly entry: string;
  readonly archived_entry: string;
  readonly sealed_sha256: string;
}
export interface VaultArchiveReceipt {
  readonly name: string;
  readonly by: string;
  readonly at: string;
  readonly directory: string;
  readonly previous_version: number | null;
  readonly new_version: number;
  readonly entries: readonly VaultArchiveEntry[];
}
export interface VaultSecretWriteResult extends VaultSecretMetadata {
  readonly archive?: VaultArchiveReceipt;
}
export interface VaultSecretWrite {
  reason?: string;
  name: string;
  value: string;
  digest_rule: import('../../contracts/generated/vocabulary.ts').DigestRule;
  set_by: string;
  set_at: string;
}

/** AES-256-GCM sealed entries under <data>/vault, the entry name bound as associated data. Values never leave except by get. */
export interface Vault {
  /** Explicit key creation through the key provider. The vault never creates a key on its own. */
  initKey(): Promise<void>;
  putSecret(input: VaultSecretWrite): Promise<VaultSecretWriteResult>;
  secretMetadata(name: string): Promise<VaultSecretMetadata | null>;
  secretIdentity(name: string): Promise<SecretCipherIdentity | null>;
  secretHistoryIdentities(name: string): Promise<SecretCipherIdentity[]>;
  secretHistory(name: string): Promise<VaultSecretMetadata[]>;
  secretNames(): Promise<string[]>;
  readSecret(name: string): Promise<VaultSecretMaterial | null>;
  recentSecrets(names?: readonly string[]): Promise<VaultSecretMaterial[]>;
  unsetSecret(name: string, by: string, at: string): Promise<VaultSecretMetadata>;
  put(name: string, value: string | Uint8Array): Promise<void>;
  /** Null when there is no entry of that name. Throws VaultError when the key is wrong or the entry was altered or renamed. */
  get(name: string): Promise<Uint8Array | null>;
  getText(name: string): Promise<string | null>;
  has(name: string): Promise<boolean>;
  /** Entry write time only; no decrypted bytes or master-key access. */
  stat(name: string): Promise<{ written_at: string } | null>;
  /** Names only, sorted. */
  list(): Promise<string[]>;
  remove(name: string): Promise<boolean>;
  /** Read-only authenticated check of every entry, when the provider supports it. */
  verify?(): Promise<VaultVerification>;
}

/**
 * Checks that the vault's master key is available and opens this vault, and returns nothing a vault holds: every read takes
 * the key from the provider and checks it (the key-check file, or an existing entry) before it looks for a file, and no entry
 * has the name read here. Throws what the provider throws for a missing key, or VaultError for a key of another vault.
 */
export async function checkVaultKey(vault: Pick<Vault, 'get'>): Promise<void> {
  await vault.get('hub.vault-key-check-probe');
}

// ---------------------------------------------------------------- authorizations (B04)

/** Body of an `authorization@1` record. The latest record per (permission, subject, object) wins. */
export type PackShareAudience = { kind: Extract<ShareAudience, 'pack_users'>; pack: string };
export type ShareAudienceInput = string[] | PackShareAudience;

export interface AuthorizationBody {
  /** Absent on legacy user shares; pack audience subjects are pack_users:<pack>. */
  share_audience?: ShareAudience;
  permission: PermissionKind;
  /** Usually a user id; WHOLE_HUB for a resource configuration. */
  subject: string;
  /** Pack id, `pack@version`, resource id, shared object key, or WHOLE_HUB. */
  object: string;
  /** True when this record withdraws the permission (unassign, revoke, unshare, withdraw a publication). */
  revoked: boolean;
  /** Digest of the exact content the permission covers (B04 F[1]); required for a publication and a resource configuration. */
  bound: string | null;
  decided_by: string;
  decided_at: string;
  expires_at: string | null;
  note: string | null;
  /** Digest of the decision this one follows for the same (permission, subject, object), null for the first: the chain of decisions. */
  supersedes: string | null;
}

export type AuthorizationRecord = StoredRecord<AuthorizationBody>;

export interface AuthorizationInput {
  shareAudience?: ShareAudience;
  permission: PermissionKind;
  subject: string;
  object: string;
  bound?: string | null;
  expiresAt?: string | null;
  note?: string | null;
}

export interface Authorizations {
  /**
   * Records a decision; each one is a new record that names the one it follows. publish (object `pack-id@x.y.z`, `bound` the
   * SHA-256 of the exact pack content): only the decider for themselves, with an active publish right, and only the owner of
   * the pack id (the subject of its first publication); a version once published keeps its content. Withdrawing a
   * publication is the owner or an admin. Every other permission is decided by an admin.
   */
  grant(by: Principal, input: AuthorizationInput, tx?: Transaction): Promise<AuthorizationRecord>;
  revoke(by: Principal, input: Omit<AuthorizationInput, 'bound' | 'expiresAt'>, tx?: Transaction): Promise<AuthorizationRecord>;
  /** Latest record for the triple, revoked or not. */
  latest(permission: PermissionKind, subject: string, object: string): Promise<AuthorizationRecord | null>;
  /** True when the latest record is a grant that has not expired. */
  isActive(permission: PermissionKind, subject: string, object: string): Promise<boolean>;
  history(query: { permission?: PermissionKind; subject?: string; object?: string } & PageQuery): Promise<Page<AuthorizationRecord>>;

  teamsOf(by: Principal, kind: 'pack' | 'resource', object: string): Promise<{teams:import('./teams.ts').Team[];all:boolean}>;
  packSources(by: Principal, userId: string): Promise<Array<{pack:string;via:'user'|{team:string}}>>;
  assignTeam(by: Principal, teamId: string, packId: string, options?: { expiresAt?: string | null; note?: string | null }): Promise<AuthorizationRecord>;
  unassignTeam(by: Principal, teamId: string, packId: string, note?: string | null): Promise<AuthorizationRecord>;
  assignResource(by: Principal, resourceId: string, subject: string, options?: { expiresAt?: string | null; note?: string | null }): Promise<AuthorizationRecord>;
  unassignResource(by: Principal, resourceId: string, subject: string, note?: string | null): Promise<AuthorizationRecord>;
  canUseResource(userId: string, resourceId: string): Promise<boolean>;
  assign(by: Principal, userId: string, packId: string, options?: { expiresAt?: string | null; note?: string | null }): Promise<AuthorizationRecord>;
  unassign(by: Principal, userId: string, packId: string, note?: string | null): Promise<AuthorizationRecord>;
  grantPublishRight(by: Principal, userId: string, note?: string | null): Promise<AuthorizationRecord>;
  revokePublishRight(by: Principal, userId: string, note?: string | null): Promise<AuthorizationRecord>;
  /** Resource configuration (deployment instance, environment class, source-to-tree mapping, freeze release), bound to a content digest. */
  configureResource(by: Principal, resourceId: string, bound: string, note?: string | null, tx?: Transaction): Promise<AuthorizationRecord>;
  /** Appends a resource decision inside the caller's transaction; the ordinary authorization checks still apply. */
  configureResourceInTransaction(by: Principal, object: string, bound: string | null, note: string, tx: Transaction, revoked?: boolean): Promise<AuthorizationRecord>;
  /** Latest active configuration of a resource, or null. */
  resourceConfig(resourceId: string): Promise<AuthorizationRecord | null>;
  /** Latest active decisions in one verified query; missing/revoked/expired entries are absent. */
  resourceConfigs(resourceIds: readonly string[]): Promise<Map<string, AuthorizationRecord>>;
  /** One share record per audience member. `object` is the key a reader check uses, for example `src:<sha256>` or a run id. */
  share(by: Principal, object: string, audience: ShareAudienceInput, note?: string | null): Promise<AuthorizationRecord[]>;
  unshare(by: Principal, object: string, userId: string | PackShareAudience, note?: string | null): Promise<AuthorizationRecord>;

  /** Current active shares; only an enabled administrator can list them. */
  shares(by: Principal, object?: string): Promise<AuthorizationRecord[]>;

  packsFor(userId: string): Promise<string[]>;
  packsForMany?(userIds:readonly string[]):Promise<Map<string,string[]>>;
  canUse(userId: string, packId: string): Promise<boolean>;
  canPublish(userId: string): Promise<boolean>;
  usersOf(packId: string): Promise<string[]>;
  usersOfMany?(packIds:readonly string[]):Promise<Map<string,string[]>>;
  isSharedWith(userId: string, object: string): Promise<boolean>;

  /** Current owner of a pack id (latest publication or ownership transfer), or null when never published. */
  ownerOf(packId: string): Promise<string | null>;
  /** Admin: explicitly transfers team pack ownership to another enabled user and returns the new publish record. */
  transferPackOwnership(by: Principal, packId: string, toUserId: string, reason?: string | null, tx?: Transaction): Promise<AuthorizationRecord>;
  /** Team pack IDs whose current owner is `userId`. */
  ownedPacks(userId: string, tx?: Transaction): Promise<string[]>;
  /** The owner's active publication of `pack-id@x.y.z` (with its bound digest), or null when unpublished, withdrawn or expired. */
  publication(packVersion: string): Promise<AuthorizationRecord | null>;
  /** Latest active publication decision for `packId` (single current version per pack id), or null. */
  currentPublication(packId: string, tx?: Transaction): Promise<AuthorizationRecord | null>;
  /** True when the pack or version has an un-superseded historical revocation record (read-only compatibility). */
  hasRevokedPublication(packOrVersion: string): Promise<boolean>;
  /** True when publication() is non-null and, when `bound` is given, binds exactly that digest (B04 R[1], R[2]). */
  isPublished(packVersion: string, bound?: string): Promise<boolean>;
}

// ---------------------------------------------------------------- actions (B05) and pointers

/** Body of an `action@1` record: one immutable action the Hub performed itself. */
export interface ActionBody {
  action: ActionKind;
  run: string | null;
  item: string | null;
  /** Input references (reference URIs or record digests). */
  inputs: string[];
  /** component@version that performed the action. */
  component: string;
  /** Lease and fencing token; milestone 1 actions carry none. */
  lease: { lease: string; fencing: number } | null;
  started_at: string;
  ended_at: string;
  result: ActionResult;
  error_code: string | null;
  /** Receipt of a boundary validation (submissions and uploads); null for other actions. */
  acceptance: Acceptance | null;
  /** Every not-accepted code of a boundary validation, first cause first. */
  codes: string[];
  detail: Record<string, unknown>;
}

export interface PointerState {
  name: string;
  target: string;
  /** Number of moves so far, starting at 1. */
  version: number;
  moved_at: string;
  /** Digest of the move_root action record of the latest move. */
  action: string;
}

export interface MoveInput {
  name: string;
  /** Explicit metadata refresh without changing the target, guarded by the previous move. */
  refresh?: boolean;
  expected_action?: string | null;
  /** Expected current target; null when the pointer must not exist yet. */
  expected: string | null;
  next: string;
  /** Account that triggered the move, when a person did. */
  by?: Principal | null;
  /** Production run that triggered the move (B05 R[4]). */
  run?: string | null;
  /** component@version that decided the move, default records.pointers@1. */
  component?: string;
  note?: string | null;
}

export type MoveResult =
  | { moved: true; pointer: PointerState; action: StoredRecord<ActionBody> }
  | { moved: false; current: PointerState | null };

/** Named compare-and-set pointers (the current knowledge roots). Every move writes a move_root action in the same transaction. */
export interface Pointers {
  get(name: string, tx?: Transaction): Promise<PointerState | null>;
  move(input: MoveInput, tx?: Transaction): Promise<MoveResult>;
  /** Every pointer whose name starts with `prefix`, ordered by name. Read-only. */
  list(prefix: string): Promise<PointerState[]>;
  /** The move_root actions of one pointer, newest first by default. */
  history(name: string, query?: PageQuery): Promise<Page<StoredRecord<ActionBody>>>;
}

// ---------------------------------------------------------------- call log (B08)

export interface CallLogInput {
  /** Default now. */
  at?: Date | string;
  /** W3C trace-id: 32 lowercase hex characters, not all zero. */
  traceId: string;
  /**
   * The Hub's W3C span id for this call (16 lowercase hex characters, not all zero); generated when absent. Two calls with
   * equal fields stay two lines because their span ids differ; give the same span id when retrying a failed append.
   */
  spanId?: string;
  userId: string | null;
  /** Client session id from the Circle-Session-Id header (client declared). */
  sessionId: string | null;
  /** Tool name or protocol method. */
  tool: string;
  runId: string | null;
  /** The call arguments. Only their digest and size are kept; the content is never stored. */
  arguments: unknown;
  /**
   * B08 F[7]: at most 1024 bytes of the arguments after the server redacted them by the tool's input schema (every free-text,
   * secret or private field removed). Optional; not kept when the credential scanner flags it. See the README (decision 11).
   */
  argsPreview?: string | null;
  callResult: CallResult;
  acceptance?: Acceptance | null;
  errorCode?: string | null;
  durationMs: number;
  /** The real reason behind a neutral answer such as SOURCE_UNAVAILABLE. Kept outside the record; shown to admins only. */
  adminNote?: string | null;
  /** Full private reasons, individually stored outside the public record and JSONL. */
  adminReasons?:readonly string[];
  /** What the client reported in MCP initialize (clientInfo): kept as an `mcp-client-declaration@1` record linked to the line, never verified. */
  client?:{name:string;version:string|null}|null;
  /** The server token of the call; with mcpSessionId it binds the client declaration, never stored in the body. */
  tokenId?:string|null;
  /** initialize only: the Mcp-Session-Id the Hub issued in this answer (Streamable HTTP); binds the declaration. */
  mcpSessionId?:string|null;
}

/** Body of a `call_log@1` record: one MCP call (B08). The admin note is not part of it. */
export interface CallLogEntry {
  at: string;
  trace_id: string;
  span_id: string;
  user: string | null;
  session: string | null;
  tool: string;
  run: string | null;
  args_digest: string;
  args_size: number;
  args_preview: string | null;
  call_result: CallResult;
  acceptance: Acceptance | null;
  error_code: string | null;
  duration_ms: number;
}

/** A queried call-log line; JSONL stores its receipt fields only and omits private database metadata. */
export interface CallLogLine extends CallLogEntry {
  /** Digest of the call_log record; it does not cover the admin note. */
  digest: string;
  /** The real reason behind a neutral answer; present for admins and in append's result, never in JSONL. */
  admin_note?: string | null;
  /** Full reasons returned only by administrator queries; absent from JSONL and ordinary reader queries. */
  admin_reasons?:string[];
}

export interface CallLogQuery extends PageQuery {
  userId?: string;
  sessionId?: string;
  tool?: string;
  runId?: string;
  /** The W3C trace id of one call. */
  traceId?: string;
  /** One call by its own digest. */
  digest?: string;
  /** The digest of the call arguments (`argumentDigest`), to find the calls made with exactly these arguments. */
  argsDigest?: string;
  /** Inclusive lower and exclusive upper bound on `at`. */
  from?: string;
  to?: string;
}

/** What one client session did in a period, tool by tool. A refused call is one the Hub answered with an error or did not accept; refusals counts them by error code. */
export interface CallSession {
  user: string;
  session: string;
  first: string;
  last: string;
  tools: Readonly<Record<string, { calls: number; refused: number; last: string; refusals: readonly { code: string | null; calls: number; last: string }[] }>>;
  /** The runs the session started, oldest first. */
  runs: readonly string[];
}

export interface CallSessionQuery {
  /** The tools that count; a session that called none of them is left out. */
  tools: readonly string[];
  /** From when on; a query for one session or for named runs may leave it out. */
  from?: string;
  userId?: string;
  sessionId?: string;
  /** Only the calls of these runs. */
  runs?: readonly string[];
}

export interface CallLogErrorCountQuery {
  userId: string;
  tool: string;
  errorCode: string;
  since: string;
  path?: string;
  objectKey?: string;
  requestDigest?: string;
}

export interface CallLog {
  /**
   * Records one call (database first, then the JSONL line). When the file write fails the call is still recorded and a
   * RecordsError says so; repeating append with the same input and span id writes the missing line.
   */
  append(input: CallLogInput): Promise<CallLogLine>;
  /**
   * Admins see every call with admin notes; a user sees only their own calls, without admin notes. The account is re-read
   * on every query (a disabled account sees nothing, a demoted admin only their own calls). Newest first by default.
   */
  query(principal: Principal, query?: CallLogQuery): Promise<Page<CallLogLine>>;
  /** The client sessions of a period, the one that called last first, under the rule of `query`: administrators see every account's, a user their own. */
  sessions?(principal: Principal, query: CallSessionQuery): Promise<CallSession[]>;
  countRecentErrors?(query: CallLogErrorCountQuery): Promise<number>;
  /** The initialize declaration of this account, token and Hub-issued Mcp-Session-Id; null when the session declared none. */
  declaredClient?(userId:string,mcpSession:string|null,tokenId:string|null):Promise<{name:string;version:string|null}|null>;
  /** The newest initialize declaration made with this account and token, for showing a connection; it binds no write. */
  latestDeclaredClient?(userId:string,tokenId:string):Promise<{name:string;version:string|null;at:string}|null>;
  /** Newest call timestamp (`at`) per requested run readable by `principal`. */
  latestAtByRun?(principal: Principal, runs: readonly string[]): Promise<Map<string, string>>;
  /** Appends to the JSONL files every call logged in [from, to) that its file is missing (after a crash). Returns the lines written. */
  repairFiles(range: { from: string; to: string }): Promise<number>;
}

// ---------------------------------------------------------------- the kit

export {type MemoryIndex,type MemoryHead} from './memory-index.ts';
export type {PurgeRequester,PurgePending,PurgeRequestBody} from './personal-sync.ts';
export type PersonalSyncStore=Pick<PgPersonalSync,'state'|'purgeRequests'|'confirmPurge'|'usageForSpace'|'stableItem'|'registerClient'|'openSession'|'inventory'|'missing'|'upload'|'download'|'operation'|'abort'|'collect'|'object'|'limits'|'resume'|'transact'|'fingerprint'|'head'|'stage'|'bindings'|'note'|'nativeBytes'|'credit'|'reserve'|'checkpoint'|'retained'|'assertCapacity'|'commit'|'result'|'sourceBytes'|'memoryProjection'|'modeCheck'|'changeMode'|'modeOperation'|'memberMetadata'|'sessionClient'>;
export {PgPersonalSync} from './personal-sync.ts';
export { PgBotStore, interactionIdOf, type BotSettingsRow, type BotMemberEnablementRow, type BotConversationState, type BotInteractionDecision, type BotPendingAnswer, type SessionListFilter } from './bot-store.ts';
export interface RecordsKit {
  bot?: import('./bot-store.ts').PgBotStore;
  memberDeletions?: Pick<import('./member-deletions.ts').PgMemberDeletions,'preview'|'prepare'|'finish'|'status'|'registerCacheRoot'|'registerBotFilesRoot'|'registerHandover'|'registerLeaseHandover'>;
  personalSync?:PersonalSyncStore;
  personalPayloads?:Pick<PgPersonalPayloads,'scope'|'account'|'withStagingSlot'|'stage'|'holdPack'|'get'|'put'|'object'|'inspect'|'cleared'|'purge'|'mode'|'purgedRunOriginals'>;
  memoryIndex?:import('./memory-index.ts').MemoryIndex;
  spaceIndex?: import('./space-index.ts').SpaceSearchIndex;
  config: Pick<HubConfig, 'dataDir' | 'logDir' | 'limits'>;
  store: RecordStore;
  objects: ObjectStore;
  artifacts: Artifacts;
  vault: Vault;
  variables: import('./variables.ts').RecordVariables;
  /** The masking dictionary (B02 R[11]); absent on a fake that reads no business system. */
  masking?: import('./masking.ts').MaskingRules;
  principals: Principals;
  teams: import('./teams.ts').Teams;
  authorizations: Authorizations;
  pointers: Pointers;
  callLog: CallLog;
  /** The counters of the records pool; absent on a fake. */
  poolStats?(): import('./db.ts').PoolStats;
  close(): Promise<void>;
}

export interface OpenRecordsOptions {
  /** Optional instrumentation: credential-scanner byte counts only, never bytes or matched values. */
  onCredentialScan?: (byteLength: number) => void;
  /**
   * Default true: apply pending migrations (the connection's role then owns the tables). False for the runtime role, which
   * may only read and append: the schema must already be migrated by the owner (migrateRecords), else MigrationError.
   */
  migrate?: boolean;
  /** Supplies the vault key; without one every vault operation fails with VaultError. */
  keyProvider?: KeyProvider;
  /** Clock for created_at, expiry and the call log; default the system clock. */
  now?: () => Date;
  /** Connection pool size, default 10. */
  maxConnections?: number;
}

export type RecordsConfig = Pick<HubConfig, 'dataDir' | 'logDir' | 'database' | 'limits'>;
