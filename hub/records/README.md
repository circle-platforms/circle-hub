# records

## Short isolated read scopes

`withReadScope(read, {isolated:true})` creates a separate cache even inside an active page scope. Its caches are cleared at completion; parent and child retain one shared retirement generation and active-scope registry. Ordinary scoped writes invalidate parent and sibling caches, and destructive invalidation retires the whole group, so neither adapter can reuse stale values. The default nested behavior is unchanged. This is cache-lifetime control, not an authorization shortcut or a persistent derived-record cache.
## Concurrent private-cache retirement

Private extraction caches are removable projections. Member deletion and a publisher discarding its staging directory may remove the same path. Retirement accepts `ENOENT` throughout recursive removal and when opening a vanished directory for its durability sync; permission, I/O and sync errors still fail the deletion rather than claiming storage cleanup completed. The deterministic regression removes a real staged directory after `lstat` but before `chmod`, and separately removes the root before `open`; neither test depends on timing or retries.

## Personal-pack records and result audiences (decision 134)

Personal publications, grants/revocations, retirements and team transfers are append-only registered records, indexed
by owner/id rather than global pack id. `personalPackGrants` reduces the newest decision per audience, and
`mayUsePersonalPack` gives the owner and current member/all-administrator grantees use; no administrator bypass is added.
`runIsSharedWith` respects frozen personal namespaces before legacy sharing policies. A new promoted team run follows
current assignments, while an older personal run keeps its original audience.

Raw personal metadata is read through authorized package views, not `rec:` record access. `sourceForRun` preserves
private-run boundaries and original capture/read-tier rules. A frozen declaration lends an ordinary own upload only
within its run; team-connection observations and Hub-generated files keep their established run scope. Personal-space
captures and personal-credential sources still require their independent grants. Knowledge and engine enforce the
complete result-ground rule at admission and read time.
No migration or change to existing record/object bytes is required for these new registered kinds.


## Space search projection (decision 133)

Migration 9 adds the projection; migration 10 consolidates its token copies into `knowledge_space_search_documents`,
keyed by the immutable entry record. `knowledge_space_search` retains only version/path/entry references. Unchanged versions
reuse token documents without rereading or tokenizing entry bodies. Existing projection rows migrate without altering any
record, root or reference. GIN lives on document tokens; scopes filter reference rows before paging. Completion counts detect
missing references. Runtime grants for documents and references remain SELECT and INSERT.

Migration 11 maintains an incremental token-byte counter for each version and quota scope. Only newly inserted references
increase its counter; an idempotent retry adds nothing and writes never sum a space's historical references. Current active
entries alone feed new space versions, so withdrawals and replacements free current quota while old references remain readable.
Product mounts use independent quota scopes, even though their visible space is team. A damaged completed projection reconciles
only that version's counter before rebuilding missing rows.

The administrator configures `CIRCLE_HUB_MAX_ENTRY_INDEX_BYTES` (default 1 MiB, 1 KiB–16 MiB),
`CIRCLE_HUB_MAX_SPACE_INDEX_BYTES` (default 64 MiB, 1 KiB–4 GiB) and `CIRCLE_HUB_MAX_PRODUCT_INDEX_BYTES` (default 1 GiB,
1 KiB–16 GiB). These count UTF-8 token bytes plus 4 bytes per token and 64 per referenced document in the current version,
independently of personal content/history capacity. Entry overflow asks for shorter or split content; current-version overflow
asks for withdrawal/replacement or an increased configured limit. For a product, which nobody reading it can change, both ask
only for the administrator's increased limit. All use `SPACE_INDEX_LIMIT`, and writes to personal and team spaces are admitted
transactionally. Search skips an over-limit or incomplete scope and reports warnings alongside available matches. Raising a limit permits unfinished projection work to
resume; failed batches are not marked ready.

The limits protect the database, not memory: nothing loads an index into the process, and a search reads by GIN. The space
limit is what bounds a member, who can write up to a capacity of 1 GiB and whose writes are refused at the limit. Nobody but a
sync writes a product mount, and a product's knowledge is as large as the product: at the default limit of the spaces, 64 MiB,
a real product version no longer fitted and a whole line went unsearched. Hence a separate bound, set to catch a sync that runs
away (a pack that multiplies entries) and not to size a product. A synthetic corpus of 60,400 entries took 94 MB of logical
tokens as 211 MB of document heap, TOAST and indexes, 92 MB of it GIN, and 39 MB of reference rows: 2.7 times the logical size.

Searches only read this projection. `states` tells, in one statement over the ready and counter rows, which scopes may be
searched, whatever their size. Building is the background round's (`hub/knowledge` README), and `ready`, which counts a
version's references and repairs a damaged counter, is a build's check, never a search's. `present` says which rows of a batch
have their reference already: that is how a build resumes. Documents go in multi-row statements, in record order, at most 500
documents or 1 MiB of tokens each; `document` tokenizes outside a transaction for a caller that wants to.

Migration 30 adds `refused_space_bytes` and `refused_entry_bytes` to the counter row of a version: the limit its build passed.
While that limit stands `states` reports the refusal and the build is not tried again, in this process or the next; a limit
that rose ends the refusal without a write. A purge needs no change: it deletes these rows by quota scope.

Historical token documents, version/path references, counters, GIN and B-tree indexes still occupy PostgreSQL disk. They are not
reclaimed by withdrawal and their physical bytes are not the logical token quota or content quota: the independent synthetic
review measured reference rows at about 2.7 times their charged snapshot metadata. That observation is not a deployment size
estimate. Administrators must provision and monitor database/backup disk separately. Runtime grants allow updating only the
counter's `token_bytes` and refusal columns; its quota/version identity and history remain protected. Existing migrations retain their SQL bytes;
only the pre-existing whole-source freeze assertion is refreshed. No new data SHA check is added.

`objects.put/stat` accept the caller transaction; upload-only `artifacts.ingest` does too. Space import registers the object,
artifact and version through the same connection after a complete snapshot capacity preflight, avoiding a nested pool wait.
Objects remain immutable; no existing source bytes are deleted or rewritten.


Decision 130, second round item 4 reuses `principals.resetPassword` from both the host CLI and the console command bridge. No migration or new record shape: the existing password revision, forced change, console-session revocation and append-only history apply equally.

Decision 130, second round item 3: password validation and database errors use “密码” in Chinese. Historical source text and the scanner’s recognition of synonyms are unchanged.

Persistence layer and identity primitives of the Hub: model elements B01 B02 B04 B05 B08, R01 and R02 (visibility).
The package owns `hub/records/**`, `hub/config/**` and `hub/testing/**`. Other packages code against
`hub/records/api.ts` (types and pure helpers) and open the kit through `hub/records/index.ts`.

```ts
import '../config/guard.ts';                      // first import of every entry point: refuses CIRCLE_SERVER_*
import { loadConfig } from '../config/index.ts';
import { migrateRecords, openRecords } from '../records/index.ts';

await migrateRecords({ database: ownerDatabase }, { runtimeRole: 'circle_hub' });          // as the owner role (decision 16)
const kit = await openRecords(loadConfig(process.env), { keyProvider, migrate: false });  // as the runtime role
```

`openRecords(config)` without `migrate: false` still migrates with the connection's own role (one role owns everything).

| Module | Elements | What it does |
| --- | --- | --- |
| `canonical.ts`, `digest.ts` | B01, B03 | RFC 8785 canonical JSON; SHA-256 helpers; record digest = SHA-256 of the canonical `{kind, schema, provenance, created_at, body}` |
| `ids.ts` | | `prefix_ULID`, lowercase Crockford base-32, monotonic within a process |
| `migrations.ts`, `store.ts`, `db.ts` | B01 | forward-only checksummed migrator, owner and runtime roles; append-only `records` + `record_index`; `RecordStore` |
| `objects.ts` | B02 | content-addressed bytes under `<data>/objects/ab/<sha256>` |
| `scan.ts`, `artifacts.ts`, `text.ts` | B02, B04, R02 | `source_artifact@1` records, credential scan and refusal, accepting the findings of a document (`acceptFindings`, `scanDigest`), read tiers, `canRead`, tier-aware `source()` (optionally pinned to one record) |
| `vault.ts` | | AES-256-GCM sealed entries under `<data>/vault`, `KeyProvider`, `FileKeyProvider`, `maskedForDisplay` |
| `principals.ts` | R01 | users, revocable tokens, `authenticate`, first-admin bootstrap, role history |
| `authorizations.ts` | B04, R01, R02 | `authorization@1` records in one chain per decision; `packsFor`, `canUse`, `canPublish`, `ownerOf`, `publication`, `isPublished`, `usersOf`, shares, resource configuration |
| `pointers.ts` | B05 R[4] | compare-and-set pointers; every move is a `move_root` action in the same transaction |
| `calllog.ts` | B08 | one line per MCP call: `call_log@1` record, `call_logs` row, `<log dir>/calls-YYYY-MM-DD.jsonl`; admin notes apart |
| `../config` | | `loadConfig(env)`, `assertNoRetiredEnvironment`, `guard.ts` |
| `../testing` | | `startPostgres()` (temporary cluster from the embedded binaries), `openTestRecords()` |

## Storage

Decision 130 adds migration 8 for console passwords. User rows hold a random-salt scrypt digest and a mandatory-first-change
flag, never plaintext. Password revisions prevent a verification from creating a session after a concurrent reset.
Password changes and administrator resets append a `user_history` snapshot marked `password_changed`, revoke all console
credentials and preserve the account's Circle tokens. Console credentials expire after 12 hours and are excluded from
device listings; disabling an account still invalidates every credential. Existing accounts retain their identifiers and
tokens; administrators without a password can use their existing backup token and reset a password on Team.

The scrypt parameters are N=131072, r=8, p=1, with two concurrent derivations per process and constant-time comparison.
See [OWASP's password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
and [Node 24 crypto](https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptoscryptpassword-salt-keylen-options-callback).
User/list APIs never return password material. The existing migration snapshots cover the appended migration; applied SQL
remains unchanged. Runtime UPDATE grants include only the new password columns in addition to the existing mutable fields.

Tables (migration 1, `records`): `records` (seq, id, digest, kind, schema, provenance, created_at, body, size),
`record_index` (key, value, digest, record_seq), `objects` (sha256, size, media_type, created_at), `users`,
`user_history`, `tokens`, `pointers`, `call_logs`, `call_notes` (digest, note, at), plus the journal `schema_migrations`.
Triggers reject UPDATE, DELETE and TRUNCATE on `records`, `record_index`, `objects`, `user_history`, `call_logs` and
`call_notes` (SQLSTATE `HU001`). Mutable state is only `users`, `tokens` (hashed), `pointers` and the vault files, as the
brief says.

Migration 27 adds `trace_spans`, the diagnostic rows of [hub/telemetry](../telemetry/README.md) (B08 R[5]): not records, no
digest, no append-only trigger; the runtime role has SELECT, INSERT and DELETE, and rows older than 14 days are deleted.
`trace-usage.ts` owns the process trace context and counters, with its closed names in `trace-names.ts`.
Telemetry imports them through `api.ts`; records never imports telemetry.
`Database.query` and `FileObjectStore.get` add their usage to the current step through this local context; `Database` measures nothing outside a trace. `stagingSlots` keeps the async context of the
call that asked, as the sandbox's slot pool does: a later call's pump starts the work.

Migration 28 holds `resource_samples` and `process_events`, which belong to hub/health: diagnostic data, outside the append-only
chain, on which the runtime role has SELECT, INSERT and DELETE. `Database.stats()` and `RecordsKit.poolStats()` give that package
the pool's counters; `createPool` uses a `pg.Client` subclass to count connections that could not be opened, because `pg.Pool` has
no event for them.

Migration 31 adds `trace_spans.client_platform`, the platform a client declares at MCP `initialize` (decision 147, B08 F[14]),
and the partial index `trace_spans_mcp_releases` for the p95 by release on the console's 运行状况 page. The platform is not in
`ClientDeclaration`: the declaration a client's writes are bound to stays its name and version.

`createPool` takes `statementTimeoutMs` for a pool whose statements the server must cut off (the reads of that page);
`principals.some(ids)` reads the accounts a page names, however many the team holds.

Data directory (all directories 0700): `objects/ab/<sha256>` (files 0400), `vault/<name>.sealed` and `vault/key-check`
(0600), `logs/calls-YYYY-MM-DD.jsonl` (0600; `CIRCLE_HUB_LOG_DIR` can move it). A backup needs the database, `objects/`,
`vault/` and the vault key (a private file under `<data root>/keys` on every platform, decision 137, which backups leave out: it is moved only with `circle-hub key export --confirm | circle-hub key import`).

With writers stopped, `records verify --vault` authenticates the files and separately checks the named secrets against
their authenticated metadata. A retained version needs its exact sealed entry, ciphertext digest and character count.
Each name counts once, including when several files lack the same metadata. A revoked name with no retained ciphertext
can still have valid metadata. Opaque entries such as session state are counted only as files. The verifier reports
counts, never creates a key check and leaves any recovery to a separate operation.

Record kinds and schemas this package writes: `source_artifact@1`, `action@1` (validate refusals, `move_root`),
`authorization@1`, `call_log@1`. Their body shapes are the TypeScript types in `api.ts` (`SourceArtifactBody`,
`ActionBody`, `AuthorizationBody`, `CallLogEntry`). Index keys this package uses: `artifact.*`, `authz.*`, `pointer.name`,
`action.kind`, `action.run`, `action.user`. Other packages choose their own namespaced keys.

## Decisions

1. **Bodies are stored as their RFC 8785 text, not as jsonb.** jsonb and text both reject a raw U+0000, while a submission
   must be stored verbatim (B05 R[3]); the canonical text escapes it. Every read recomputes the digest from the stored row and
   throws `IntegrityError` when it differs. A row this process verified already and reads again with the same envelope and the
   same body text is the same bytes, so its digest is not computed again (a bounded cache of verified copies, kept only for
   byte-canonical rows); any difference is checked in full, so a row changed behind the triggers is still refused (B05 R[5]).
2. **`created_at` is the exact `toISOString()` form** (UTC, milliseconds, years 0001-9999: timestamptz refuses the extended
   forms). It is part of the digest, so a put is idempotent only when the caller passes the same `created_at`; without one
   the Hub clock is used. An identical digest returns the existing record (`created: false`) and still adds any new index
   entries. Records that stand for a decision or an event therefore carry something that makes them unique (decisions
   7, 10, 11), so two equal events in one millisecond are never merged.
3. **Canonicalization** follows JSON.stringify for numbers and strings and sorts members by UTF-16 code units. Object members
   whose value is `undefined` are omitted; lone surrogates, NaN and infinities, `undefined` or holes in arrays, bigint,
   functions, symbols, cycles and non-plain objects (Date, Map, Buffer, class instances) are refused with a JSON Pointer
   (`CanonicalizationError.path`). Unicode noncharacters are accepted. **Input that cannot be canonicalized is kept as an
   object instead** (B05 R[3] "未受理的提交照样原样保存"): JSON text containing a lone-surrogate escape is valid JSON, and
   JSON.parse turns it into a lone surrogate, so the submission cannot be a record body. The caller stores
   `JSON.stringify(received)` (which writes the lone surrogate as `\udXXX` and round-trips exactly) with
   `objects.put(bytes, 'application/json')` and puts a record whose body names that object and the refused path; the test
   "a submission canonicalize refuses ..." shows the path. No new protocol code is needed by records; which code the
   submission answer carries (for example `SUBMISSION_SCHEMA_VIOLATION`) is the runs package's choice.
4. **Credential scan (`credential-scan@2`)**: detectors `private_key`, `bearer_credential`, `basic_credential`, `jwt`,
   `password_assignment`, `cloud_key`. Findings keep detector, byte offset, line and column, never the matched text, at most
   100 (`truncated`). The bytes are scanned in every form a reader could be served: UTF-8 (and, for bytes that are not valid
   UTF-8, the lossy UTF-8 decode `text()` serves, GB 18030 when valid, and windows-1252, the WHATWG reading of ISO-8859-1
   labels); UTF-16 with a byte order mark, or without one when the zero high bytes of ASCII characters show it; the same
   bytes without NUL (the text a reader gets); and every double-quoted string that holds an escape, with the escapes undone,
   up to four levels deep (a note in a KityMinder JSON export, the double-encoded agile answer, `\uXXXX`-escaped Chinese).
   A hit inside such a string is reported at the string's opening quote. Key forms: `key = value` with `= : => := ： ＝ |`,
   quoted (also escaped or typographic quotes) or not; `password VALUE` (command lines, `.netrc`); `<password>VALUE</…>`;
   YAML with the value on the next line; `host:port:db:user:password` lines; Chinese labels with `：=是为` or a space.
   Values must look like a secret (6 to 200 printable ASCII characters with a digit or symbol; the forms without a sign
   also need a letter and a digit and no hyphenated English word); placeholders, plain and dotted words, paths and the
   exact reference syntaxes `${…}`, `$VAR`, `%VAR%`, YAML tags (`!vault`), anchors and aliases, and `@/path` are not
   secrets, while a value that merely starts with `@` or `!` is. `token` keys: a credential prefix (`auth_token`) takes
   any secret-looking value, another identifier (`PLM_TOKEN`, `userToken`, `X-Token`) a token-shaped one (16 or more
   characters with letters and digits), pagination keys (`nextPageToken`) none. `pass`/`pwd` count only as a word of
   their own or a camelCase part (not `bypass`). Every pattern stops after 101 accepted hits and every look-ahead is
   bounded by the next header, so a scan is linear and its memory does not grow with the number of hits. **Bytes that are
   not text** (a compressed, archive, PDF or image container by its signature, or more than 5% C0 control bytes) are
   recorded as `inspected: false`, never as clean; any hit in them still counts.
5. **Upload with a credential hit** (B02 R[4], B05 R[3]): no object, no `source_artifact` record. A `validate` action is kept
   with `acceptance: not_accepted`, `codes: [CREDENTIAL_IN_UPLOAD]`, the subject `{sha256, size, media_type}`, the scan
   conclusion, the upload session/message ids and the uploader; the file name is not kept. `ingest` then throws
   `RecordsError` with code `CREDENTIAL_IN_UPLOAD`, the registered fix and the findings in `detail`.
   A **connector read or generated artifact with a hit** is stored with read tier `retain_only`, unless an admin accepted
   exactly these findings of exactly these bytes and the Hub read or made them (decision 18; a record with a person as
   author, such as hub/runs' copy of a value from a user's own record, stays `retain_only`). A hit belongs to the bytes:
   when the newest scanner version among the records of some bytes found a credential, every record of them reads as
   `retain_only` unless an acceptance in force covers it (a re-scan with a newer scanner takes effect by writing a new
   record). An upload that is **not
   inspected** is accepted with the tier asked for and `scan.inspected: false`; consumers decide what that means for them
   (see Needs, knowledge and connectors).
6. **Visibility and reads** (B02 R[3], F[5], R02). Visibility is `{readers, admins, packs, shareable}`: uploads during a run
   are `{[uploader], true, [], true}`; session excerpts for personal candidates `{[uploader], false, [], false}`; reads with
   a personal credential `{[reader], false, [], false}` (I read "只对读的人可见" as excluding admins); reads with a shared
   credential `{[], true, [packs bound to the resource], false}`. At most 64 readers and 64 packs. Connector reads are never
   shareable and only what admins may read can be shareable (B04 R[3]). **A share names one record**:
   `artifactShareKey(record)` = `rec:<record digest>`, so another user's upload of identical bytes stays private and the
   audience never sees its name, session or author. **An ordinary upload is its uploader's own** (decision 206, the owner's
   ruling of 2026-11-30; B02 R[3], R[7]): an upload that `upload_file` stored (`ordinaryUploaderOf`: `declared`, by a person,
   outside a personal space, `shareable`) keeps the visibility it was stored with, but `mayRead` does not let an administrator
   read it unless a run he may see binds it (a row of `run_upload_declarations` whose run `runVisible` lends it: a team run
   to administrators, a shared run to its audience, a private member run to its runner alone), the uploader's bytes are held
   in the team space, or a share names this record. The rule is read, not stored, so it holds for the uploads made before it. An
   operation capture (`client_captured`), a bed's observation and the copy held for the team are not ordinary uploads. Every
   read re-reads the account (a disabled or demoted admin loses
   access at once; the role in a kept `Principal` is not trusted). **The newest record of some bytes a reader may read
   decides**, the same for `readable()`, `text()` and `source()`, **except that a record another person supplied never
   outranks the rest**: an upload, or a record with a person as author (`author.user`, B02 F[2]), by someone other than
   the reader decides only when the reader may read no record the Hub read or made and none of their own. So no user can
   change which record, media type or provenance governs someone else's reads by uploading the same bytes (an upload is
   declared, its media type is the uploader's word, and a connector re-read returns its first record, so the upload would
   otherwise stay the newest for good). `records()` still lists every record, oldest first, and `canRead()` answers for
   the one record it is given. **A read can be pinned to one record**: `source(principal, sha256, { record })` and
   `text(..., { record })` take the digest of a source_artifact record of these bytes (for example the record a connector
   read returned); that record decides, or the answer is `null` when it is no record of these bytes or the reader may not
   read it, and the credential rule below applies to it the same way. (Until 2026-10-22 the record whose tier let the most
   through decided, the oldest on a tie; the integrator changed it with the findings acceptance, so the accepted record,
   which is newer than the retain_only one, decides; the exception for other people's records came with the review of
   that change. Consequence: a newer record with a narrower tier, for example a connector read at function_bytes_only of
   bytes someone uploaded earlier, narrows what a reader who may read both gets.) Its tier is the effective tier, except
   that a credential hit no acceptance in force lifts makes it retain_only (decision 18).
   **Bytes go to readers only through `source(principal, sha256, {consumer})`**: model_readable to anyone,
   function_bytes_only to `consumer: 'function'` only, retain_only to no one
   (`bytes: null` with the note `含凭据，原文不可读` or the tier's label). `trustedBytes(sha256)` ignores the tier and is for
   backup verification and re-scanning only, never for pack functions, parsers or projections. Absent and forbidden give
   the same `null`. A recorded object whose file is missing is `IntegrityError`, not absence.
7. **Authorizations**: one record per decision, and every decision names the one it follows for the same (permission,
   subject, object) (`supersedes`), under a per-triple advisory lock; so a decision is always its own record, even when it
   repeats an earlier one in the same millisecond, and the decisions form one chain. The latest wins; expiry is checked at
   read time against the kit clock. Admins decide assignments, publish rights, resource configurations and shares. **A
   publication** (`publish`, object `pack-id@x.y.z`) needs: the decider as its subject, an active publish right, a SHA-256
   `bound` of the exact pack content (B04 R[1]), and ownership: the subject of the first publication of a pack id owns it
   (R01 R[0] "新版本只能由包的所有者发布"; first publications are serialized per pack); a version once published keeps its
   content (another bound is `ConflictError`; withdrawn versions may be listed again with the same content). Withdrawal is
   the owner or an admin. Ownership outlives a revoked publish right; there is no ownership transfer (B04 has no kind for
   it). Use `publication(packVersion)` or `isPublished(packVersion, bound)` to ask whether a version is published instead
   of reading publish records. The decider is re-read from `users` on every decision. `assign` does not know pack kinds:
   refusing system packs is the caller's check. Publish rights use the object `WHOLE_HUB` (`*`), resource configurations
   the subject `WHOLE_HUB`.
8. **Role changes** have no permission kind in B04, so they are recorded as append-only snapshots in `user_history`
   (user, name, role, disabled, changed_by, changed_at), one per change. The last enabled admin cannot be demoted or disabled;
   admin-set changes are serialized by an advisory lock. `rename` (owner's requirement of 2026-11-04) lets an admin
   rename any account, a disabled one included, with the name rules of `createUser`, and appends the snapshot with the
   new name. It refuses a deleted member (whose row migration 23's trigger also freezes), an unchanged name and a name a
   live account holds; like `createUser` it may take a deleted member's name (`users_live_name`, migration 19). Records name accounts by id; a
   rename changes only what is shown and the name login and `--as` take. Migration 25 and `RUNTIME_GRANTS` give the
   runtime role `UPDATE (name)` on `users`. The first administrator's default name, `DEFAULT_ADMIN_NAME` (`admin`), is
   exported from `api.ts` for the installer, `init-admin`, `user create` and the console's setup page.
   Full names (decision 225): migration 8 `member_full_name` adds the nullable `users.full_name` (1 to 100 characters, a
   column check), and `RUNTIME_GRANTS` lets the runtime role update that column. `setFullName(by, value)` writes only the
   caller's own row, under `lockActive`, so a disabled or deleted account cannot; `fullNameOf` (pure, `full-name.ts`) trims
   the value, takes an empty one as clearing it and refuses a control character or more than 100 characters. `fullNames(ids)`
   reads the full names of live accounts in one query, and `externalIdentityBindings(owner)` the issuers and bind times of
   an account's external identities. A full name changes no login, permission or record, so no `user_history` snapshot is
   appended, and `userOf`, `User` and `Principal` do not carry it. A deleted member's tombstone keeps it, frozen like every
   column (`member-deletion-integrity.test.ts` probes it), and the configuration snapshot's strict `users` shape includes it.
9. **Tokens** are 32 random bytes in base64url (43 characters), shown once; only the SHA-256 is stored. `authenticate`
   accepts `Bearer <token>` (scheme case-insensitive) and refreshes `last_used_at` at most once a minute. A user may issue and
   revoke their own tokens; revoking someone else's token looks exactly like revoking an absent one (`false`).
10. **Pointers**: a per-name advisory lock, then compare; a refused move writes nothing and returns the current state;
    `next` must differ from `expected`. The `move_root` action records expected, next, the new version, the previous
    move's action digest (`previous_action`, chaining the moves), the triggering run, the component and the person, if any
    (B05 R[4]); so every move is its own action record. `list(prefix)` is a read-only listing by name prefix, added for
    the named documents (`doc:`) of hub/server.
11. **Call log**: arguments are reduced to the SHA-256 and byte size of their canonical JSON before anything is written
    (`JSON.stringify` text when they are not canonical JSON). Each call has a W3C span id (`spanId`, generated when the
    server gives none), so two calls with equal fields are two lines; retrying an append with the same span id is
    idempotent. A client session header outside printable ASCII is kept as `sha256:<digest>`. **`adminNote`** (the real
    reason behind a neutral answer, scenario 6) is kept outside the `call_log` record, in `call_notes`: the digest a user
    sees covers exactly what the user sees, so no note can be tested against it. `query()` adds notes for admins only and
    re-reads the account each time; a user sees only their own calls. The database is authoritative; the JSONL line carries the public receipt and
    is written after the commit; when that write fails, `append` throws
    `RecordsError` and a retry with the same span id writes the missing line; `repairFiles({from, to})` appends every line
    a file misses (after a crash), leaving a line cut by a crash as it is. **B08 F[7]** (first 1 KB of the arguments after
    schema-based redaction): records accepts an optional `argsPreview` (at most 1024 bytes) and does not keep one the
    credential scanner flags. The MCP server puts its redacted preview and the code and optional path of each error in
    private administrator reasons. Error messages and fixes can quote input values and remain in the caller's response.
    The public receipt and JSONL stay free of argument text.
12. **Configuration**: `CIRCLE_HUB_DATA_DIR`, `CIRCLE_HUB_PORT` and one of `CIRCLE_HUB_DATABASE_SOCKET_DIR` /
    `CIRCLE_HUB_DATABASE_HOST` are required; there is no default database and no default port (the earlier verification
    stack still runs on its port on the same Mac). Hosts are loopback IP literals only (`localhost` is refused). Any unknown
    `CIRCLE_HUB_*` name refuses to start (typo protection, same reasoning as the retired-name guard); secret-looking names are
    pointed at the vault. `allowUnknown` lets a client program (an admin shell with a client token) declare names it reads
    itself. Uploads are capped at 256 MiB (the scanner decodes an upload into strings; V8 strings end near 512 Mi
    characters) and requests at 512 MiB. The full list with Chinese descriptions is `HUB_ENVIRONMENT` in
    `hub/config/names.ts`. The key file of the vault master key defaults to service `circle-hub`, account
    `vault-master-key` (the platform's and the brief's name; it was `vault` before 2026-10-22; `DEFAULT_KEY_SERVICE`,
    `DEFAULT_KEY_ACCOUNT`). `CIRCLE_HUB_KEYCHAIN_SERVICE` and `_ACCOUNT` are retired since 2026-11-03 (decision 137, no macOS
    keychain): a process that has either set refuses to start (`RETIRED_NAMES`), and `HubConfig` has no key names. The Hub calls no model
    (decision 15 of `docs/hub-r4-progress.md`): `CIRCLE_HUB_JEV_MODEL`, which named the typed-judgment model, was removed
    on 2026-10-22 and is refused as unknown, like every other name the Hub does not read. **Names only platform commands read** (`PLATFORM_ONLY_ENVIRONMENT`,
    today `CIRCLE_HUB_LIBPQ_BIN`) are tolerated and never read, so an operator shell that sets them can run
    `circle-hub serve`; the list is the values of hub/platform `PLATFORM_VARIABLES` that hub/config does not read, and a
    test keeps the two equal. `CIRCLE_HUB_HOME` is not one of them: the platform reads the data root from
    `CIRCLE_HUB_DATA_DIR` and refuses `CIRCLE_HUB_HOME` as unknown, so tolerating it here would let `serve` ignore a
    directory the operator meant (see Deviations). Tests also keep the retired-name guard of hub/config and the copy in
    hub/platform equal, and the key name defaults.
13. **The pool never reads secrets from the environment or files**: every connection parameter is explicit and the password
    is a function, so pg never falls back to `PG*` variables or `~/.pgpass`. A password, when TCP needs one, comes from the
    caller (the platform reads it from the vault).
14. **Migrations** run in one transaction under an advisory lock. Refusals (`MigrationError`): an applied version this program
    does not know, a checksum or name mismatch, or a pending version below an applied one. Migration 1 must not change once it
    has been applied anywhere: append migration 2 instead. (Migration 1 changed in the review round of 2026-10-22, before
    the package was ever committed or applied to any database other than the tests' temporary ones: schema ids as contracts
    `SchemaId`, index values limited in bytes, `call_logs.span_id` and `args_preview`, `call_notes`.) **Schema ids**: the
    table's CHECK (`^[a-z][a-z0-9_-]*@[0-9]+$`) is a shape backstop, like those on kind and provenance, and lets a
    leading-zero major through; the exact rule is contracts `SchemaId` (lowercase letters, digits, `_` and `-`, a major
    without leading zero), applied by `put()` before the query and again on every read (a stored record that does not
    satisfy it is `IntegrityError`). Migration 1 keeps its applied text; no migration was added for this. Component and
    generator ids (`name@major`) use contracts `Versioned` the same way.
15. **Errors**: `RecordsError` and its subclasses (`IntegrityError`, `LimitError`, `AccessError`, `ConflictError`,
    `MigrationError`, `VaultError`) carry Chinese messages; `code` is a registered protocol code only when the failure belongs
    to the caller (today only `CREDENTIAL_IN_UPLOAD`), otherwise `null`. `TypeError` means the calling code passed a malformed
    value; validate tool input (zod) before calling, its messages are for developers. Every value that PostgreSQL would
    refuse (cursors beyond the bigint range, extended years, index values over 1000 bytes of UTF-8, schema ids) is refused
    before the query, so callers never see a raw driver error for their input.
16. **Two database roles** (append-only must hold against the running Hub itself): the owner role applies migrations
    (`migrateRecords`) and grants the runtime role exactly `RUNTIME_GRANTS`: SELECT and INSERT on the history tables, the
    column UPDATEs the mutable tables need (users: name, role, disabled, updated_at and password fields; tokens: last_used_at, revoked_at, revoked_by;
    pointers: target, version, moved_at, action_digest), SELECT on `schema_migrations`; no DELETE, TRUNCATE or DDL, and
    not the owner, so it cannot `DISABLE TRIGGER` either (all refused with 42501). `grantRuntime` refuses a runtime role
    that owns the tables. The runtime role opens the kit with `migrate: false`, which only verifies that exactly this
    program's migrations are applied.
17. **Vault**: AES-256-GCM with a 12-byte IV and the full 16-byte tag (`authTagLength: 16`); any other IV or tag length is
    refused. When entries exist but `key-check` is missing, the key must open an existing entry before the check is
    written; otherwise every operation is refused, so a second key never seals entries next to those of the first.
18. **Accepting the findings of a document** (integrator's decision of 2026-10-22; **removed by decision 161, 2026-11-12**:
    `acceptFindings`, `revokeFindings`, `scanFindings` and the `source` command are gone, nothing is held or covered at
    ingest, and what follows only describes how records stored before are still read: a held record stays held, an
    acceptance recorded before is still honoured, and a record made under the content scan takes no part in either). A product manual read through a
    connector can contain example URLs with a user name and a password (`ftp://user:<password>@<host>/<path>`), which
    the scanner reports as `basic_credential`; under decision 5 such a manual would stay `retain_only` and never enter the
    knowledge tree. An admin may therefore decide, explicitly and auditably, that the findings of exactly those bytes are
    no credentials. The scanner itself is unchanged and no hit is ignored by a rule of thumb.
    - `scanDigest(scan)` = SHA-256 of the RFC 8785 canonical JSON of `{scanner, findings: [{detector, offset}]}` (findings in
      scan order: offset, then detector). Positions and detector ids only; line, column, `inspected`, `truncated` and an
      earlier acceptance take no part, so another scanner version or another finding set gives another digest.
    - `artifacts.acceptFindings(admin, sha256, note?)`: only an enabled admin (the account is re-read; `AccessError`
      otherwise). The stored bytes are scanned again with the current scanner (never a finding list handed in). Refused
      with `ConflictError`: bytes that are not stored (a refused upload keeps none); bytes whose every record is an upload
      or has a person as author (there is nothing an acceptance could lift); a scan without findings; and a
      **truncated** scan (more than 100 findings): `scanDigest` binds only the 100 positions kept, the
      admin was never shown the rest, and past a pattern's cap of 101 hits the rest were never looked for, so accepting it
      would lift text nobody examined (B04 R[1]: a permission covers exactly the bound content). The decision is the
      existing B04 resource configuration, no new permission kind: `authorizations.configureResource(admin,
      scanAcceptanceKey(sha256) = 'scan:<sha256>', scanDigest(scan), note)`, one append-only record in the chain of
      decisions of that object (connectors and anyone else listing `resource_config` decisions must expect these
      objects; see Needs). `revokeFindings(admin, sha256, note?)` appends the withdrawal; the chain stays. These are admin
      actions, not MCP tools: their refusals carry Chinese messages for the admin and `code: null`.
    - **Notes** (on an acceptance and on a withdrawal) are refused (`RecordsError`, nothing recorded) when the credential
      scanner flags the note itself, or when the note shares a run of 6 consecutive characters without white space with
      the text around a finding: the line of the hit and the next one (for a key header, the key material after it), in
      the decoded and unescaped form the scanner found it in. That catches a pasted password, a pasted
      `user:<password>@host` and a sentence that quotes either; the comparison runs on the fly and keeps nothing. It is a
      guard against copying, not a proof: a password shorter than 6 characters quoted alone, or one described in other
      words, is not caught, and a note that quotes harmless text from those lines (an address, a command word) is refused
      too. Write notes in your own words.
    - Ingest of a **read or generated** artifact with hits that the Hub read or made (`author.user` null): when the
      configuration `scan:<sha256>` is in force and its bound digest equals `scanDigest` of the fresh scan, which is not
      truncated, the record keeps the requested tier (default model_readable) and `scan.accepted = {by, at,
      authorization}` names the decision (`authorization` is the digest of the configuration record); the findings stay as
      found. Otherwise nothing changes (`retain_only`). The acceptance's digest is part of the dedupe key (only when there
      is one), so repeating the ingest under the same decision returns the accepted record, and a later decision gets a
      record of its own. **What a person supplied is never lifted** (B02 R[4]: acceptance is for what the Hub reads from
      configured sources or makes): an upload with a hit is refused whatever was accepted, a record with a person as author
      (for example hub/runs' `runs.record@1` copy of a value from the user's own record) stays `retain_only`, and neither
      an upload record nor such a record whose bytes a newer scan flags is lifted at read time. Whether bytes are the
      Hub's is decided by the record: not an upload and `author.user` null (connectors and knowledge set no person;
      `upload_file` and hub/runs' `rec:` inputs set one).
    - Reads check the acceptance again at every use (B04 R[1]): a hit is lifted only for a record the Hub read or made,
      only while the configuration is in force, and only when its digest equals `scanDigest` of every scan of the newest
      scanner version that found something and none of those scans is truncated. A withdrawal makes the bytes
      `retain_only` again at once, also through records written while the acceptance held; so does the first record of a
      newer scanner version whose findings differ (or any newer version: its scanner id is part of the digest), until an
      admin accepts that scan. Other bytes (an edited manual) have another SHA-256 and are never covered.
    - Records are never changed: their stored tier describes admission time. Decision 20 now computes the effective
      tier from current acceptance and the requested policy; a historical scan-imposed hold is not a reason to skip a
      currently accepted source. Explicit requested retention remains in force.

19. **Carrying findings acceptance to derived bytes** (task `derived-acceptance`, 2026-10-23; extends decision 18;
    **removed by decision 161**: `prepareDerived` now gives the content scan's assessment and `coverDerived` is gone, so a
    view marks and leaves out nothing; derived receipts stored before are still honoured at read).
    `IngestInput.derivedSources` offers source byte digests for a Hub-generated artifact. Records verifies the links,
    the source records and their entire Hub-owned ancestry, current administrative acceptance and complete scans. Each
    finding of the derived bytes must match an accepted source finding exactly, in memory. The internal scanner returns
    the detected credential value for assignments/authentication forms, the token for token-shaped forms and the complete
    observed private-key material (not a shared header). Existing decoding/unescaping applies; key JSON escapes are decoded.
    Alternative decoded hits collapsed to one reported position all need coverage; extraction beyond its bound fails closed.
    - This is not an automatic administrative decision. The stored scan has `derived.sources`: source byte SHA-256,
      the exact source-artifact record and its covering administrative decisions (`by`, `at`, `authorization`). No
      matched text, substring, context, password fingerprint or matched-text digest is stored, logged or returned.
      Source bytes and authorized document reads still use the ordinary artifact pipeline. `scan.accepted` remains
      the separate, direct acceptance of these exact bytes; `ArtifactSource.acceptance` reports effective `direct` or
      `derived` coverage, or is absent when there is no effective acceptance. The stored record is never rewritten.
      `source held` lists scan-hit byte sequences, including those now accepted, with current tier and one of
      “直接受理 / 由派生覆盖 / 没有受理”; `source findings` shows the same current state and safe source/decision references.
      This includes revoked derived receipts whose historical record still says model-readable.
    - Only actual inputs qualify. `src:` names source bytes and `rec:` can pin a source-artifact record. A knowledge
      view names `tree:<root>/` and pins the exact `tree_root@1` composition with a `rec:` reference; records verifies
      its inline sources and `tree_root-sources@1` parts. A different composition or an accepted document elsewhere
      in the Hub cannot provide coverage. Unknown input links fail closed. Every input, including clean inputs, must
      have a Hub-owned ancestry: an upload or human author anywhere in the chain prevents inherited acceptance.
      Cycles and chains beyond 32 records fail closed; explicit retain-only source records cannot provide coverage.
    - At every artifact read, all newest scan evidence and all recorded dependencies are checked again. Revoking any
      source acceptance immediately withholds derived bytes, including through a multi-stage chain and a pinned read.
      No acceptance result is cached across reads. Stored scans and coverage are immutable facts, so reads check
      their scanner/digest and current dependency decisions without re-scanning bytes (decision 20). A replacement
      administrative decision needs a new ingest to refresh an
      existing derived receipt; a historical receipt cannot silently substitute another source record or decision.
      Truncated or uninspected scans, and incomplete exact-match extraction, cannot provide or receive coverage.
    - `Artifacts.prepareDerived` builds one operation-scoped matcher for a Hub-generated artifact. It returns only an
      opaque assessment function and safe source/decision metadata; `coverDerived` remains the single-input convenience
      wrapper. Knowledge shares one matcher across all entries/rows and final ingestion. Whole-answer scanning and
      coverage remain mandatory: part assessments do not establish whole-answer admission.
    - **Model-owner handoff:** this extends the administrative exception described in decision 18, not the set of
      automatically trusted credential content. B02 R[4] must describe inheritance from explicitly accepted Hub sources,
      while uploads and human ancestry remain excluded. B04 F[0] must include that derived use of a scan acceptance;
      B04 R[1] still requires current decisions on every read. No model or contracts bytes were changed here.

20. **Batch coverage and metadata-only reads** (scale follow-up to decision 19, 2026-10-23).
    - `RecordStore.getMany` and `findMany` verify every record digest in bulk; `Authorizations.resourceConfigs` selects
      the newest active decision per requested key in one query, preserving withdrawals and expiry. A coverage context
      loads actual source/composition records by graph frontier, memoizes ancestry and effective acceptance for this
      operation, and obtains all candidate scan/decision metadata in batches. It scans only currently accepted source
      bytes once, building an in-memory exact-value-to-source map. Each entry then performs lookups in that map.
      The map never leaves records and is not persisted; no matched-text fingerprint is computed or stored.
    - `prepareDerived` handles are bound to their origin/author by a package-private WeakMap. Ingest uses the private
      assessment function (public method replacement cannot forge a result) and revalidates current source scan metadata
      and authorizations in batches before storing coverage. Returned evidence is copied, so mutating a preview cannot
      alter the matcher. Ingest snapshots caller-owned bytes before any asynchronous preparation so the stored bytes,
      scan and coverage fact always refer to the same content. The context dies with the operation; no live authorization
      cache spans separate reads.
    - Reads do not load source bytes or run the credential scanner. They compare current scanner identity and stored
      scan metadata digests, validate each recorded source/decision and the Hub-owned ancestry, then apply the requested
      read policy. New derived receipts explicitly carry `scanner` and `scan_digest` (a positions/detectors digest, not
      a digest of matched text); older receipts already bind the scan through their immutable record. A newer scan or
      revoked/expired/replaced dependency holds the bytes immediately. Reading the requested object's bytes still
      verifies its content-addressed identity through ObjectStore.
    - New artifact records store `requested_read_tier`, separate from historical `read_tier`. Current acceptance can
      remove a scanner-imposed hold, while an explicit requested retain-only tier is preserved. No stored record is
      rewritten. Legacy records without `requested_read_tier` use a compatibility default: current acceptance restores
      model-readable unless an accepted/derived annotation on a still-retained record proves an explicit retain request.
      This is a policy default, not evidence of an unrecorded historical request; an explicit request on an old,
      unaccepted record cannot be reconstructed. The synthetic scale guard includes held source-record pins under a
      current acceptance.
    - Whole-file truncation remains a refusal of inherited coverage; the scanner still keeps at most 100 findings.
      Knowledge reserves a deterministic budget for retained parts and index keys, reports coverage and budget omissions,
      and checks the final complete byte sequence. **Follow-up:** admitting an answer as separately checked parts is
      not implemented; this would need an explicit format/policy decision rather than bypassing the scanner cap.

21. **A bot decision is written once, and recorded without a row lock** (`bot-store.ts`, `recordDecision`;
    `bot_interaction_decisions` of migration 6). The runtime role has `SELECT, INSERT, DELETE` on the table: no UPDATE, so no
    `SELECT … FOR UPDATE` either (PostgreSQL asks for UPDATE on at least one column to lock a row), and the grants stay as they
    are. The first answer to an interaction is claimed by `INSERT … ON CONFLICT DO NOTHING RETURNING` and what is stored is read
    back: the same answer again is a `duplicate`, a different one a `conflict`, and a row once written is never changed. Two
    answers arriving together are decided by the insert the database lets through (read committed: the second waits for the
    first transaction, then finds its row). `bot-store-runtime.test.ts` runs the whole store as the runtime role granted exactly
    `RUNTIME_GRANTS`; the store's other tests use the owner role, which has every privilege and hides a statement the grants do
    not allow.
22. **The approval mode of a conversation is the member's, not the host's** (`bot_conversation_states.mode`). `setConversationMode`
    writes only the mode, in one statement (a first write creates the row with the other fields at their defaults);
    `recordHostState` takes what the host reports but never changes the mode of an existing row, in the SQL of its conflict
    branch too, so a first write of either kind cannot undo the other; `conversationModes` gives back the kept modes of
    conversations of one member. `upsertConversationState` keeps writing exactly what it is given.
23. **A question the member answered waits until the host has taken the answer** (`bot-store.ts`; goal page 17-3). `recordDecision` only
    writes the answer (decision 21); it no longer clears `bot_conversation_states.pending_interaction`, which is what the host reported it waits on and
    is read by the member's other computers while the host is away. Every state the store gives back carries `pending_answer`
    (`{ interaction_id, decision, decided_at, delivered: false }`, or null): his answer to the question that still waits, found in
    `bot_interaction_decisions` through the id of the question (`interactionIdOf`: `interactionId`, `interaction_id` or `id` of the host's
    document), so there is no second copy that could disagree with the record. `answerTaken` removes the question once the host has
    taken the answer: only when the answer is on record, and only the question it is for (a newer question stays; a document that names no id
    goes, as it did before); the statements are SELECT … FOR UPDATE and UPDATE of `pending_interaction`, `updated_at`, which the runtime grants
    allow (`bot-store-runtime.test.ts` runs them as that role). `conversationsOfInteraction` names, for one member, the conversations a question
    waits in or an answer is on record in for an interaction id; `answersTo` gives the answers on record to questions; and
    `modeOfCurrentConversation` gives the mode to tell a host that does not say which conversation is the member's current one, with a message
    that names no conversation: that of the conversation last worked in when it is manual or when none is manual, null when it is auto and
    another is manual (the guess never weakens what he set). A host that says its current conversation is told the mode kept for exactly that
    one (`conversationModes`).

## Following the append log (decision 146)

A background reader that wants what changed uses `readAppended` with an `AppendCursor` (`append-cursor.ts`), not a position of
its own: `seq` is handed out before commit, so a transaction can commit below a position already read, and `seq > cursor` never
sees it. The cursor keeps a `settled` mark, below which nothing can still appear, and looks again above it, returning each
record once. `settled` moves to the last horizon's position once a later horizon's `pg_snapshot_xmin` has reached the last
horizon's `next`, so it is one read behind even when nothing is open. An open transaction delays `settled`, never what is
returned. A new cursor waits a short while for the transactions open at its start, so a whole read right after it misses none
of them; one open longer than that may commit unseen, and only a later whole read of the history finds it.

That rule needs two facts PostgreSQL does not give unasked. `next` must be above every transaction id handed out so far, and
`pg_snapshot_xmax` is not: it is one past the last id to complete, and a younger transaction can be open above it and in no
snapshot. So `appendHorizon` reads `pg_current_xact_id()`, the id its own statement takes after its snapshot, at a cost of one
id and about 40 bytes of WAL per read; it takes no `tx`, because in a transaction that already has an id that function returns
the older one. And a writer must have its id before its position: `seq` is drawn before the row is written, and the
`ON CONFLICT` check can then wait for a transaction writing the same digest, holding a position no horizon can see. So `put`,
the only writer of `records`, asks for the id in the `WHERE` of its insert, which runs before `seq` is drawn.

`appended` reads the range by primary key and its entries by `record_index_digest`, so it costs what was appended in that range
and reads no body: its rows select work, and acting on a record stays a verified read. The runtime role needs no new right.

## Limits

- The scanner is heuristic: it misses credentials written as free prose ("the default password of the bed is ..."), BOM-less
  UTF-16 text with no ASCII characters, and content inside containers it cannot read (recorded as not inspected); it may
  flag unusual strings. A literal example password in a document (a manual's `user add … password Test@1234`, an example
  URL `ftp://user:Test1234@192.0.2.10/`) is a hit: such a manual read through a connector is `retain_only` until an admin
  accepts the findings of exactly those bytes (decision 18), or their findings are covered by their actual accepted inputs (decision 19). Placeholder passwords are no hit (`ftp://user:secret@host/path`
  is not one: `secret` is a placeholder word). Rules are versioned (`credential-scan@2`); changing them means a new
  scanner version, and a new version's findings need a new acceptance.
- An acceptance is per byte sequence: every edited release of a manual needs its own decision. A scan with more than 100
  findings keeps the first 100 (`truncated`) and cannot be accepted at all: such a document stays `retain_only` (see Open
  questions). The note check of decision 18 is a guard against copying, not a proof that a note holds no secret.
- The scan runs on the event loop: measured on the development machine, 32 MiB takes 0.1 to 0.5 s for text and up to about
  1 s for binary, so a 256 MiB upload may block other calls for several seconds. Moving the scan to a worker thread is a
  later option.
- Defaults: 32 MiB per upload or object (at most 256 MiB), 256 MiB per record body (`CIRCLE_HUB_MAX_RECORD_BYTES`, 64 KiB to
  256 MiB; 16 MiB until 0.5.25, decision 247), request limit at least the base64 size of an upload. Over-limit input is
  refused whole (`LimitError`), never truncated. One object may be larger than an upload: the copy of a record that a run
  binds as an input (`IngestInput.recordCopy`) is stored up to the record limit and the 64 KiB of fields around the body, and
  an answer of a business system (`IngestInput.answerLimit`, only with the origin `read`) up to the limit of the route it was
  read under (a route declares at most 256 MiB); the upload limit is the one for what a client sends.
- Vault values are at most 64 KiB; entry names `^[a-z0-9][a-z0-9._-]{0,99}$`.
- No leases or fencing tokens yet (`ActionBody.lease` is always null in milestone 1); effect and request records are out of
  scope.
- `startPostgres` cannot run as root (PostgreSQL refuses); the CI runner must be an ordinary user. A test process killed with
  SIGKILL leaves its cluster running (SIGTERM, SIGINT and SIGHUP clean up).

## Tests

All tests use a temporary PostgreSQL started by `hub/testing/postgres.ts` (one cluster per test file, one fresh database per
test) and temporary directories; nothing outside the temp directory is touched, and no network except loopback.

```sh
node --test "hub/records/**/*.test.ts" "hub/config/**/*.test.ts" "hub/testing/**/*.test.ts"
npx tsc --noEmit
```

Covered: RFC 8785 vectors (sections 3.2.2-3.2.4, appendix B numbers) and independently computed digest vectors; ids;
configuration and the retired-name guard (also as a child process), the upload cap, the retired keychain names,
tolerated platform-only names, the removed `CIRCLE_HUB_JEV_MODEL` refused as unknown; drift against hub/platform (retired
names, platform-only names, key name defaults) in
`hub/config/drift.test.ts`; append-only enforcement on every history
table; idempotent put; exact round trip of NUL and other characters; every contracts schema id accepted and leading-zero,
upper-case and empty ones refused, on put and on read; `Versioned` component and generator ids; index values by bytes;
cursor and year bounds; the verbatim path for a lone surrogate; tamper detection behind the triggers; paging and order;
transaction rollback; concurrent migrators, checksum, unknown-version and gap refusals; no password-file fallback; owner and
runtime roles (every kit operation as the runtime role, every tampering statement refused); objects (layout, modes, corruption
detected, never overwritten, size cap, missing file); vault (missing key, explicit init, tamper, renamed entry, wrong key,
truncated tag, IV length, missing key-check, names only, masked display); scanner positives (also inside JSON strings at
several depths, UTF-16 without BOM, GBK, lossy UTF-8, NUL-split keys, the new key forms), negatives on prose and look-alikes,
not-inspected bytes, offsets in every view, truncation, 32 MiB adversarial inputs per pattern with bounded memory; upload
refusal storing digest and scan only; retain_only for connector reads and across scanner versions; findings acceptance in
`findings.test.ts` (scanDigest formula and what it ignores; a synthetic manual with an example FTP URL retained before and
readable after acceptance; admin only, stale principals; nothing stored, refused uploads and clean bytes; edited bytes and
other finding sets not covered; uploads refused under an acceptance and never lifted; withdrawal at once and for new
reads; a newer scanner version not covered, also for the records the acceptance covered; no matched text anywhere in
the database; the newest readable record decides, while another person's upload never outranks the Hub's read or the
reader's own (record, media type, provenance); reads pinned to one record; a truncated scan refused and never lifted by a
configuration, at ingest or at read; records with a person as author refused, never lifted, also when an older scanner
passed them; notes that copy text around a finding refused for a URL line, a YAML value on the next line, a hit two
escape levels down in a double-encoded answer and key material over several lines); `scanWithContexts` gives the same
scan as `scanForCredentials`; derived coverage in `derived.test.ts` (offset/JSON transformations, every hit covered,
unrelated sources, withdrawals through chains, human ancestry, truncation, no matched text or matched-text digest in
records/metadata, full private-key material and multiple escaped hits at a shared position); tier-aware `source()`;
the visibility matrix with record shares and assignments; stale principals; NUL-stripped previews over intact bytes; token
lifecycle; role history and last-admin protection; authorization chains under a frozen clock and under concurrency, expiry,
deciders, publication rules and the first-publication race; pointer compare-and-set race, transactional rollback and
repeated moves under a frozen clock; call log without argument content, span ids, notes outside the digest, JSONL retry and
repair, previews, admin and user views, tamper detection; cluster cleanup on SIGTERM.

## Deviations and disagreements

- **B08 F[7] versus the brief.** B08 lists "参数前 1 KB（按 schema 脱敏后）"; the brief says digest and size only, and
  scenario 7 checks that. By the brief's own rule the model wins, so records keeps an optional redacted preview when the
  server gives one, and nothing otherwise. The server keeps the public receipt at digest and size, and sends the redacted
  preview and the code and optional path of each error of a rejected MCP tool call to the administrator reasons.
- **API changes made for the review findings** (no other package imported them yet): `Artifacts.bytes()` is gone, replaced
  by `source()` (tier-aware) and `trustedBytes()`; `artifactShareKey` takes the source artifact record, not a sha256;
  `CredentialScan` gained `inspected` and the scanner is `credential-scan@2`; `CallLogEntry` gained `span_id` and
  `args_preview` and lost `admin_note` (it is on `CallLogLine` for admins); `CallLog.repairFiles`; `AuthorizationBody.supersedes`;
  `Authorizations.ownerOf`, `publication`, `isPublished`; a publication now requires a bound; `ObjectStore.get` throws for
  a registered object whose file is missing; `OpenRecordsOptions.migrate`, `migrateRecords`, `RUNTIME_GRANTS`.
- **Findings acceptance versus B02 R[4] and B04 F[0]** (decision 18, the integrator's decision of 2026-10-22). B02 R[4]
  has no exception for a credential hit, and B04 F[0] lists the uses of a resource configuration as deployment instance,
  environment class, source-to-tree mapping and freeze release. Accepting the findings of one byte sequence is a fifth
  use of the same kind; the model owner should record it in B02 R[4] and B04 F[0]. Uploads keep B02 R[4] unchanged.
- **API additions of 2026-10-22** (nothing renamed or removed): `Artifacts.acceptFindings`, `revokeFindings`,
  `FindingsAcceptance`, `ScanAcceptance`, optional `CredentialScan.accepted`, `scanDigest`, `scanAcceptanceKey`;
  `PLATFORM_ONLY_ENVIRONMENT`, `isPlatformOnlyName`, `DEFAULT_KEYCHAIN_SERVICE`, `DEFAULT_KEYCHAIN_ACCOUNT` (renamed
  `DEFAULT_KEY_SERVICE` and `DEFAULT_KEY_ACCOUNT` on 2026-11-03, decision 137).
  (`HubConfig.jev` and `DEFAULT_JEV_MODEL`, added that day, were removed the same day when the Hub stopped calling any
  model, decision 15; `CIRCLE_HUB_JEV_MODEL` is refused as unknown now.) Changed behaviour: the newest readable record
  decides `readable()`, `text()` and `source()`
  (decision 6); the default key account is `vault-master-key`; schema ids are checked on read too; **generator ids**
  (`origin.generated.generator`) and **pointer components** (`MoveInput.component`) are checked as contracts `Versioned`
  instead of `^[a-z][a-z0-9_.-]*@[0-9]+$`, so a leading-zero major (`name@01`, `name@00`) that was accepted before is now
  a `TypeError` (contracts refuses it so that `x@01` and `x@1` cannot both exist; see Needs, connectors).
- **The inputs of a generated origin are bounded, and the bound has a name (2026-12-02).** `origin.generated.inputs` names at most
  `MAX_GENERATED_INPUTS` (200) references of at most 600 characters each; more is a `TypeError`, as before. The number is
  exported so that a caller that makes an artifact from more than that names them through artifacts that list them (the
  checkpoint of a knowledge sync does: `hub/knowledge/sync-checkpoint.ts`).
- **Changes of the review of the follow-ups (2026-10-22)**, nothing renamed or removed. Added: the optional `record`
  option of `Artifacts.source()` and `text()` (a read pinned to one record). Changed behaviour: another person's upload
  or record no longer outranks the Hub's records or the reader's own (decision 6); `acceptFindings` refuses a truncated
  scan and bytes no record of which the Hub read or made, and an acceptance never lifts a truncated scan or a record with
  a person as author, at ingest or at read (decision 18); a note on `acceptFindings` or `revokeFindings` that copies text
  from the lines carrying a finding is refused.
- **`CIRCLE_HUB_HOME` is not registered** although the follow-up asked for it: the follow-up also named hub/platform
  `PLATFORM_VARIABLES` as the source of truth, and it has no such name (the platform reads `CIRCLE_HUB_DATA_DIR` and its
  own tests refuse `CIRCLE_HUB_HOME`). If the platform adds it, `drift.test.ts` fails until it is added here.

## Open questions

- **B08 F[7]** (resolved on 2026-11-25): the server supplies the preview of a failed tool call in the private
  administrator reasons. See the server README for the fields and visibility.
- **Real manuals not sampled here**: which detectors and how many findings the real manuals give is not known to this
  package. A manual with more than 100 findings cannot be accepted (decision 18). If real manuals have that many example
  URLs, the owner decides between a new scanner version that keeps more findings per scan (an admin must still be able to
  check each one) and leaving such manuals out of the knowledge tree.

## Needs from other packages

- **contracts**: (1) **a vocabulary axis for credential kinds** (B02 R[4] "凭据种类") with the codes of `CREDENTIAL_DETECTORS`
  (or the owner's own; records then maps to them): the detector ids are written into append-only records (scan conclusions,
  refusal actions), so the axis must exist before the first deployment, and the console needs its Chinese labels. Until then
  `CredentialFinding.detector` is a local id list. (2) A protocol code for an upload over the size limit (D01 R[2]
  "超大报错不截断"); `LimitError` carries `code: null` until one exists. (3) zod schemas for `source_artifact@1`, `action@1`,
  `authorization@1` and `call_log@1` in `SCHEMA_REGISTRY`; the shapes are the types in `hub/records/api.ts`. (4) A decision
  on recording role assignment: B04 has no permission kind for it (role changes are `user_history` snapshots for now).
  (5) `PackVersion` accepts leading zeros (`01.0.0`), unlike semantic versioning and unlike `Versioned` and `SchemaId`,
  which refuse a leading-zero major; a version without leading zeros keeps ids derived from it (connectors' generator
  ids) valid.
- **platform**: (1) two roles (decision 16): run `migrateRecords({ database: <owner> }, { runtimeRole: 'circle_hub' })` as
  an owner role (for example `circle_hub_owner`, owning the database) for `serve --migrate-only`, and run the Hub as the
  runtime role with `openRecords(..., { migrate: false })`; restore as the owner (`--role=<owner>`) and run `migrateRecords`
  with the runtime role again afterwards (it applies nothing and grants again).
  (2) A `KeyProvider` (`getKey`, `initKey`; since decision 137 the platform's key file, named by the deployment settings); the database password
  from the vault when the database is reached over TCP; `import 'hub/config/guard.ts'` first in every bin entry point;
  backups of the database, `objects/` and `vault/`. (3) `HUB_CONFIG_VARIABLES` in `hub/platform/environment.ts` mirrors
  `HUB_ENVIRONMENT`; a test keeps the two equal. (The key account default is now
  `vault-master-key` on both sides, and hub/config tolerates `CIRCLE_HUB_LIBPQ_BIN`.)
- **server**: map `RecordsError.code` into `errors` (null means an internal failure); call `callLog.append` once per MCP call
  with the raw arguments (only digest and size are kept), the `Circle-Session-Id` header and the Hub's span id for the call
  (retry a failed append with the same span id); call `callLog.repairFiles` for the last days at start; never show
  `call_log` record bodies, `call_notes` or `admin_note` to users; a `RecordReader` (hub/refs) must refuse `call_log` and
  `authorization` records to non-admins; adapt `artifacts.source()` to hub/refs' `SourceReader` (consumer `function` for Hub parsers and pack functions, `model` otherwise).
- **refs**: accept a source read whose bytes are withheld by its tier (`ArtifactSource.bytes === null` for retain_only, and
  for function_bytes_only read by a model) and answer with its note without hashing or parsing.
- **runs**: check at `start_run` that the bound version is published with that exact content (`isPublished(pack@version, packDigest)`, B04 R[2]); keep a submission that cannot be canonicalized as an object (decision 3). A validation result copy intended as Hub output has `author.user = null`.
- **knowledge, connectors**: an artifact read with a personal credential, with a credential hit (`retain_only`) or not inspected (`scan.inspected === false`) never enters the knowledge tree (B02 R[3], R[4]); read bytes through `source()`, pin `artifacts.source(admin, sha256, { consumer, record: load.artifact.digest })`, and keep `author.user = null` for what the Hub reads or makes.

## Unique business keys & queries

`RecordInput.unique_key` atomically binds `(kind, unique_key)` to one immutable record (1–1000 UTF-8 bytes, no NUL); concurrent duplicates return the first verified record with `created: false`, and `RecordStore.getByKey` reads through the public API. `createRecordStore` exposes a shared writer for callers owning a transaction.

`RecordStore.findBatch` / `findDigestsBatch` issue uniform ascending and descending `record_index` queries in two grouped statements at most (keeping index order scans); `RecordStore.indexValues` gives the distinct values that the records of a kind have at an index key, in one statement without a body: it names what to look at, and a read of the record decides; `callLog.latestAtByRun` aggregates latest call timestamps by run in SQL, and `readScopeValue` memoizes derived request-scoped maps (such as console display names) within `withReadScope` until `retireReadScope()`. Migration 4 (`knowledge_space_search_record`) indexes `knowledge_space_search(record, version)` so `PgSpaceSearchIndex.search` filters active versions without full-table sequential scans. Migrations 1–3 (`baseline`, `external_member_identities`, `token_scope`) remain immutable and verified by `migrations.snapshot.test.ts`.

## Noncanonical stored representations

Canonical reads verify stored text first and fall back to strict parse+canonicalize+digest comparison, surfacing fallback counts via `recordIntegrityNotes()`. `RecordStore.lock(key, tx)` uses `BUSINESS_LOCK_SPACE` distinct from `UNIQUE_KEY_LOCK_SPACE` (`lock-namespaces.test.ts`). Call log reasons (`admin_reasons`) live in `call_reasons` alongside `call_notes` and stay admin-only and credential-screened.

## Named deployment versions

`RecordsKit.variables` persists `variable@1` and metadata-only `secret@1` objects through ordinary `resource_config` decisions (`var:<name>` / `secret:<name>`), acquiring sorted `variable-name:<name>` transaction locks and keeping secret bytes out of records and logs. `Vault.stat` exposes write timestamps only; rotation retains one previous version and collects unbound older entries on next write. Scan acceptances also emit `records.scan-accept@1` receipts (`authz.scan-accept.*`) and `authorizations.grant(by, input, tx?)` joins caller transactions.

## Sharing audiences and objects (B04, decision 35 item 22)

`share` retains the user-array API and also accepts `{kind: 'pack_users', pack}`. User decisions use the user id as
`subject`; a pack audience uses `pack_users:<pack>` and one record. New decisions carry generated `share_audience`;
legacy shares without it are user decisions only. The newest decision of each permission/subject/object wins, including
withdrawals. `shares(admin, object?)` lists only currently active decisions. Pack membership is re-read through the latest
assignment when an object is read, so unassignment revokes the audience immediately without rewriting the share.

A run share uses its immutable run id as the object. The policy object `production:<pack>` binds
`{pack, accepted_producer: 'fact'}` by canonical content digest and applies only to frozen fact-only requirements of that
pack, including future and Hub-side runs. A pack audience of a run must name that run's pack. Records expose a read-only
sharing query for consumers that have a record store; it grants no decision capability. Sharing grants viewing, never
submission or lineage continuation; it never overrides connector-source visibility, credential holding or knowledge-tree
permissions. No package-specific policy is built into these keys.

`artifacts.sourceForRun(viewer, sha, run, {consumer})` is a read-only capability for generated evidence. It reads and
validates the immutable run, checks owner/admin or current sharing access, and requires an exact `src:` digest in its
frozen source bindings or verified projected locations. Only a generated-origin artifact record can decide this read; a recorded user author does not turn Hub rendering into a connector read. Uploads and connector
originals gain no visibility from a run share. The ordinary scanner/acceptance and consumer-tier calculation is reused;
there is no trusted-bytes fallback and no source ACL rewrite. Missing/corrupt stored bytes retain the ordinary integrity
error. A source reference without the authorized run continues to use the reader's original source visibility.

### 视图性能支持：hub-view-perf

`ingest` 仍在异步工作前复制输入。新增的内部 SDK 方法 `ingestTransferred` 明确消费完整可转移缓冲区：调用方及其全部别名会被分离；池化切片等不可转移输入仍复制快照。其余来源、权限、凭据扫描、受理与入库规则共用原路径。调用方不可再次使用被消费的输入。

`getTexts` 按有界窗口批量读取并验证每个记录摘要，返回的是文本而非已校验业务对象，消费者仍须检查 JSON 和对应业务合约。`findFirstMany` 保留逐值查询的最早记录选择，单次 SQL 内按索引查询；规范编码和摘要以固定块避免整份中间字符串。当前改进由集成者接收；合成冷读不再断言进程峰值 RSS，改为断言流式读取同时持有的分段和大答复的转移（见知识包 README）；原三分之一目标保留为后续项。这里只证明合成路径，不代表持久部署或发布验证。

合成测量、预算和后续项见[视图性能任务页](../../docs/hub-r4-tasks/hub-view-perf.md)。

## 大体积扫描测试数据（2026-10-28）

`scan.test.ts` 的 1,500,000 字节图片使用固定公开种子的 SHAKE256 合成数据，避免每轮随机 base64 偶合凭据形状使 clean 断言不稳定。保留原性能、命中上限及 clean 断言，并检查输入大小和低可压缩性；另用同规模数据构造 base64 内的合成凭据形状，检查仍有 cloud_key 命中。生产扫描器没有改变。

来源及允许修改范围见任务页 `docs/hub-r4-tasks/stable-scan-fixture.md`。按集成者指令，本轮没有运行测试或类型检查；固定输入的 clean 结论和新增断言均待集成者验证，不计通过。

## MCP 标准授权的存储（决定 125，2026-11-01）

决定 125 当时追加三处可变存储。迁移合并成一份基线以后，它们按 `migrations.ts` 现在的编号落在：`oauth_clients` 和 `tokens.client_id` 在基线（迁移 1）里，`invitations` 也在基线里、由迁移 7 `drop_invitations` 删除，`tokens.scope` 由迁移 3 `token_scope` 加上。已应用迁移的 SQL 不变（`migrations.snapshot.test.ts` 固定每一条的名字和摘要，以及 `migrations.ts` 的文件摘要）：

- `oauth_clients`：客户端自己登记的名字（1–100 字，无控制字符）和 1–10 个回调地址；`registerClient` 在 10 分钟窗口内最多接受 100 次登记，超出抛 `LimitError`（按 `CLIENT_LOCK` 串行，并发时也不超），并顺带删除一天内没换到令牌的客户端（每次最多 100 个）。`client(id)` 查找。
- `invitations`：邀请码随决定 212（所有者 2026-12-02）停用，迁移 7 删除这张表，`invite`、`checkInvitation`、`takeInvitation` 和 `invitations` 不再存在；标准授权的账号是浏览器登录控制台的账号。
- `tokens.client_id`、`tokens.scope`：`issueToken(by, userId, label, client, scope)` 签发的令牌属于哪个已登记的客户端与 `token_scope`（迁移 3 `token_scope` 新增 `scope text[] NOT NULL DEFAULT '{}'`，只允许 `'bot'`；模型第 95 版起经 OAuth 签发的令牌不带范围，列和词表留着，让此前签出的令牌照常读出），`TokenInfo.client`、`TokenInfo.scope` 读出；不存在的客户端或未注册的 scope 拒签。`revokeTokenValue(token)` 按令牌值吊销（RFC 7009：持有者可吊销），吊销人记为令牌所属账号。

运行角色对 `oauth_clients` 有 `SELECT, INSERT, DELETE`（只为删除没用上的客户端；被令牌引用的，外键不让删）；令牌标签的 100 字按码点计，与 PostgreSQL 的 `length()` 一致；`hub/platform/ownership.test.ts` 的逐表拒绝清单含这张表。令牌的签发与吊销当时只记在这些可变存储里，合约里没有对应的记录类型；模型 38 起另写 `token_issuance` 记录，见下文“Token and invitation issuance records”。测试：`standard-authorization.test.ts`。

`RecordStore.countIndexed`（决定 126）：一条 SQL 统计一组 (key, value) 索引项下的不同记录，按记录类型和 `created_at >= since` 过滤，有上限；不读记录正文。控制台用它统计知识条目近 30 天被引用的次数。

`RecordStore.addIndex`（决定 127）：给一条已存的记录追加索引项。索引是派生的、只追加的（`record_index` 的触发器不许修改和删除），记录本身和摘要不变；已有的项保留、不重复，一条记录合计最多 200 项，不存在的记录不加，返回加了几项。运行引擎用它给索引之前受理的提交补上所引知识的索引。测试：`add-index.test.ts`。

The second knowledge-space review adds `Artifacts.recordUploadRefusal` for a trusted caller after its enclosing transaction
has rolled back. It appends safe scan/digest/uploader metadata only and never stores original bytes. Ordinary upload
refusals keep their existing path; a transactional importer persists exactly one surviving audit, including a shared-path
preflight refusal. The final error names that surviving audit rather than an action rolled back with the import.
Run input declarations bind an ordinary upload's exact capture and uploader in `SourceBinding.upload_declaration`.
`mayDeclareUpload` excludes another account's capture, personal-space originals and client operation captures.
`sourceForRun` checks the run's current actual readers and never changes global artifact ACLs; generated and team-read
captures keep their run-bound access. `canReadForRun` checks only permission metadata and does not read source bytes.
Only the trusted engine supplies a prospective snapshot before an automatic result and its run are persisted.

Migration 12 adds rebuildable memory heads and per-space active/history counters. Identity columns are protected from runtime updates. Projection updates and version records commit together under the shared knowledge-space business lock. Decreases update an initialized usage row instead of inserting a negative increment through an upsert constraint. Applied migrations are unchanged.

PR #132 snapshot review compared the source with main: only migration 12's two tables, one index and their runtime
column grants are appended. Earlier migration source is unchanged. Foreign keys pin heads to append-only records,
nonnegative counters stay constrained, and runtime updates cannot change document or space identities. The reviewed
whole-file snapshot is refreshed; existing per-migration SQL snapshots remain fixed. Whenever migrations.ts changes,
run migrations.snapshot.test.ts in the targeted checks, together with ownership and lock-namespace checks as applicable.

Security review migration 13 adds UTF-8 title/path/body counters and active-document counts to the existing memory
projection. It backfills only these derived columns from immutable versions, preserves historical charges and does
not rewrite earlier SQL or records. Runtime column grants cover the new counters but still protect space/document
identity. Atomic updates and rebuilds use the same accounting; defaults are 48,000 active bytes and 20 documents per
space. The reviewed source snapshot is updated together with an upgrade regression.

Credential-scan@3 adds scan-only NFKC/invisible-character folding, numeric/named HTML entities, joined path segments
and adjacent key/value segments, and canonical base64/base64url text views. These share the existing bounded recursive
expansion and detectors; compressed containers remain uninspected. Findings map to original positions (encoded literals
anchor at their opening), and internal matched values never enter public scan metadata. Stored bytes, source-byte
references and fragment identities do not change. A newly created capture includes the scanner version in its record,
so its record identity and any composition, scope list or cursor that binds it can change (see the console task's CI
view-byte review). Source acceptance is still bound to scanner version and findings; tests derive a simulated newer
scanner from the current version rather than pinning it. Existing encodings, placeholders, negatives and large-input
time/memory bounds remain covered.

Base64 runs are cut by `base64Spans`, one forward pass that yields exactly the spans of the former pattern
`[A-Za-z0-9+/_-]{24,}(?:[ \t]*\r?\n[ \t]*[A-Za-z0-9+/_-]{2,})*={0,2}` (#153). V8 kept a backtracking entry per
repeated character of that pattern and overflowed its stack on one run of about 6 MB, so a large upload got an exception
instead of a scan. The pass reads each character at most three times; the tests compare its spans with the pattern on
generated texts, count its reads and scan 8 MiB and 32 MiB runs. Findings and the scanner version do not change.

HTML character-reference data is generated through the already declared parse5 dependency, with its decoder data license
retained. A small portable decoder is checked against that parser for every named reference and numeric boundaries. Run
`node tools/gen-credential-scanner.ts --check` to check the generated data; the knowledge-contribution pack generator also
mirrors the scanner, decoder and data into its standalone skill, without a runtime package dependency. This avoids two
credential policies drifting apart; it adds no per-source hashing or data-verification pass.

### Personal payload storage (decision 138, step 2)

Migration 14 adds account/epoch-scoped PostgreSQL byte payloads, immutable digest capsules and purge journals. These
payloads use no per-epoch encryption. Equal bytes are held independently across accounts; only an account/epoch deduplicates.
New personal knowledge, directory snapshots, original captures and memory bodies are indirect from their first write.
The logical envelope digest and original source byte hash remain unchanged. Reading an active record reconstructs its
canonical body before the usual integrity check. A record with only a cleared personal holder is absent to ordinary
readers; an independent run holder preserves its original body. Explicit capsule inspection reports the personal
binding as `cleared` only after validating its immutable digest chain. Missing active payloads are
integrity failures, not successful deletion.

The owner-only, one-time migration exemption is limited to private rows whose replacement matches a verified payload
and capsule; all other columns remain identical. The migration marker prevents reuse, runtime grants cannot execute
the converter or update records, and the append-only triggers remain enabled. A deferred binding constraint rejects
capsules that would shadow unrelated records. The role regression temporarily grants UPDATE to prove the trigger
itself still rejects an application role, even with the migration flag set and spoofed temporary catalog tables.
The owner exemption also refuses a team record. Search paths pin the catalog and public schema ahead of temporary tables.

Legacy directory objects and imported originals are materialized before serving. A persistent hash-only retirement
journal resumes after crashes; purge refuses unfinished conversion or retirement. References held independently by team trees (including nested nodes) or ordinary
captures keep their global copies. Personal payload bytes are deleted by the narrow purge function; immutable
capsules and safe hashes remain. Purge also removes private search and memory projections and invalidates directory
grants. It preserves team copies. PostgreSQL backup/restore includes both payloads and capsules in one snapshot:
restoring a backup taken before a purge restores that old content. The restore command states this boundary.

No sync HTTP handler or client is provided by this step. Current mode defaults to Hub. Clearing is an internal service
operation until the checked, authenticated mode-switch routes are wired in subsequent steps.

### Personal sync transport (decision 138, step 3)

The wire protocol is specified in [docs/protocols/knowledge-sync-v1.md](../../docs/protocols/knowledge-sync-v1.md)
(decision 137); the sections below record how records stores and scopes it. `changeMode(by, input, via)` with an HTTP
requester records a purge to local as an append-only `personal-sync-purge-request@1` action (indexed
`personal.sync.purge.request.by`) instead of performing it; `purgeRequests` lists the owner's unexpired, unexecuted
requests of the current epoch and `confirmPurge` performs one as recorded, adding its digest to the mode audit. No
migration is added. The call log keeps an MCP client's `initialize` declaration as a separate
`mcp-client-declaration@1` record linked to the line, so the `call_log@1` body and its digest check are unchanged. It
is indexed (`mcp.client.session`) by account, server token and the `Mcp-Session-Id` the server issued in that answer;
`declaredClient` finds it only by all three, which is what binds a declaration to writes. A second index
(`mcp.client.token`, account and token alone) serves `latestDeclaredClient`, which the console uses only to show what a
connection last reported; it binds nothing. Declarations recorded before this index existed are not found by it.

`personalSync` is an account-scoped internal port, not an MCP tool or an HTTP handler. It rechecks the account and epoch
inside the existing personal-space transaction lock. Heads and stable UUID mappings persist across restarts; mappings
store a digest of the native identity, never its path. The state token includes the native knowledge root and memory
heads but excludes transfer timestamps and activity. Projection and personal-pack adapters, verified CAS and conflict
handling are implemented below under atomic commits; uploading alone cannot promote an object.

Migration 15 appends transport tables without changing migration 14 or its exemption. Only derived sync heads have
column-scoped UPDATE privileges. Clients, sessions, graph edges, leases, retained-history markers and operation receipts
are append-only. Client names live in removable personal payloads. Every catalog lookup includes owner and epoch;
knowing another account's object hash confers no read or deduplication right. A session freezes committed graph inventory
in indexed rows; later uploads only extend its staging leases, not that frozen inventory. Cursors bind the account,
epoch, session and frozen snapshot. Found own objects gain a session lease so concurrent expiry cannot collect them.

Upload validates the entire bounded canonical batch and scans decoded text fields before storing any part. Original
byte objects are preserved and scanned as bytes; an uninspected binary chunk remains staged, not verified or admitted
as a model-readable source. Full original reconstruction, cross-chunk scanning and evidence re-verification are checked
at atomic commit. One operation key binds the route, session and complete request; exact replay returns its
original safe receipt, including after a process restart. A failed receipt insert rolls back payloads and catalog rows.

Logical usage preserves native knowledge history and memory history, adding unique sync objects and private client
metadata per account/epoch. Byte objects count original bytes plus metadata, not base64 inflation. Concurrent admission
uses the same space lock. Session creation, registration and staging all check capacity; transferring an owned object
again does not charge twice. Atomic commit integrates this quota with native writers and projected sync records.

The owner-defined `hub_collect_personal_sync` removes only unretained objects after their last live session ends; it
preserves independent native originals and record payloads. Runtime cannot DELETE payloads or catalog rows directly.
Purge already deletes all epoch payloads, including client names and staged sync bodies; hashes/receipts remain safe
metadata. PG 18 ownership now backs up, purges and restores a real staged batch, session and operation receipt as well
as private record bodies. Returning from local to Hub uses the owner-defined hub_resume_personal function, not an
UPDATE grant on personal_spaces (Claude 2026-11-03); the HTTP mode adapter is described in step 5 below.

Decision 138 review item 1: startup retirement treats each team version's products[].root as a knowledge-record mount,
not a directory object file. It skips those mount boundaries while preserving ordinary team directory objects. The
upgrade regression covers first and repeated startup; a real synthetic produced product also stays readable after recovery.

Decision 138 review item 2: object_holds indexes exact storage fields, with SELECT-only runtime access and owner trigger
maintenance. Authorization bound objects cover resource, variable and executor definitions; pack manifests/files,
verbatim submissions, frozen executor maps, producer outputs/lists and registered feeding objects have explicit paths.
Generator inputs, arbitrary strings and ordinary grounds are not storage ownership. A non-space artifact holder keeps
that artifact outside the personal conversion. Executor-map members also keep their global bytes. Personal captures
include their trusted account/epoch in both body and deduplication identity, so a fixed-clock knowledge import cannot
reuse an independent personal-pack capture. This edit is to undeployed migration 14 under Claude's explicit permission.

Review item 3 has separate negative regressions: generated-input mentions, file names and node prose never retain a
purged private original. They assert physical file absence and normal object absence, while an actual other original survives.

Review item 4: active-scope insert guards serialize with purge through a shared scope-row lock. A personal artifact
binding requires an owning same-epoch knowledge source and a structurally exact capsule. The delayed binding check
marks new records complete as the owner; legacy completion also validates the copied object graph and atomically queues
its old hashes. Runtime has SELECT-only access to candidate and completion journals. Completion functions accept no
caller-provided byte inventory. The filesystem deletion/durability check remains the application's responsibility.
The DB application role represents the whole Hub; per-member purge authorization stays at the authenticated application
entry, just like other Hub writes. No member-level SQL isolation is claimed. Race and direct-role regressions cover this boundary.

Review item 5 adds a metadata-only cleared(record) predicate for authorized views. It joins immutable binding and purge
metadata and never loads the active private body. Capsule inspection still performs the full integrity checks when needed.

Security review bounds legacy tree traversal by account/epoch and caches at most 50,000 node keys per set. Completion validates at most 10,000 nodes and 64 levels; excess refuses completion. The 1,200-version synthetic fixture asserts distinct-account copies and indexed holder queries.

Legacy file retirement fsyncs the containing directory before recording completion. Failure keeps the pending journal and prevents purge; restart retries the directory sync even if unlink already succeeded. The durability regression injects that exact crash boundary.

Review item 9 exposes a metadata-only personal mode read and a console-only resume operation. The runtime still cannot UPDATE personal_spaces. The owner-defined resume function requires a completed local purge and a fresh UUID; the authenticated application checks the account, epoch and expected state while holding its existing space lock. New head, mode and a content-free action audit commit together. Direct runtime regression covers privileges, invalid reuse, rollback, disabled accounts and concurrent resume. General bidirectional HTTP mode switching is implemented in step 5 below.

### Atomic personal sync commits (decision 138, step 4)

Migration 16 adds scoped bindings, private notes, native-byte credits, export accounting and memory reservations. The
account lock serializes native writes, sync CAS and epoch changes. An owner-defined scope lock avoids granting UPDATE
on personal_spaces. Memory replacement checks stored records and replaces only the active owner's projection; runtime
can call the fixed-path function but cannot directly delete heads. The memory anchor plus later native records rebuilds
deletions and conflicts without resurrecting candidates.

Commit receipts bind the operation to its session and request, including failed-response replay. State conflicts retain
staged objects and return the caller's latest state. Observations and receipts are private removable payloads; action
audits contain metadata only. Native logical history and staged objects share quota accounting, with projection credits
preventing double billing. Frozen receipt size is included in usage. Result pages respect item and wire-byte budgets.

The follow-up security review hardens every owner-defined function with `search_path=pg_catalog,public,pg_temp` and
qualified parameter, return and local types. A synthetic runtime-domain exploit first reproduced history rewriting;
the regression now checks unchanged bytes and every definer's catalog configuration. Undeployed migrations 14–16
were reviewed under the coordinator's explicit correction; no conversion exemption or runtime write grant was added.

Runtime grants reject effective database TEMPORARY privilege before granting anything, including privilege from PUBLIC
or inherited roles. Runtime migration verification repeats that check at startup. Migration-owner verification remains
available; granting the table owner as a runtime role is still refused. External database owners must revoke unsafe
privileges themselves; the grant helper does not silently change database policy.

### Run-held personal uploads (decision 138 review)

Migration 17 retains the exact capture body and raw bytes of a personal upload when a run binds its artifact. An
owner-only trigger performs the copy inside the run append transaction, with a shared epoch lock; failed appends retain
nothing. Existing bindings are backfilled by the same owner-only function. Runtime has SELECT only on run_originals
and cannot invoke the retention helper directly. The original records row and its logical digest stay unchanged.

Purge removes the personal link and grant; the independently held run original remains readable through the existing
source/run authorization and read tier. Retention creates no upload declaration and does not widen source ACLs.
Captures carrying a personal scope keep that qualification even after their link is cleared; ordinary team import still
requires its existing qualification. The new table is included in PostgreSQL backups; no file layout or
per-epoch encryption was added. A historical purge that already removed bytes cannot be undone from a digest.

The invoker-only `hub_read_records()` has no function-level SET clause: its fully qualified SQL must inline so digest
predicates reach `records_digest_key` before reconstructing private or run-held bodies. A 50,000-record plan regression
checks present and absent digest reads as both migration owner and runtime role, without a timing threshold or forced
planner settings. Every SECURITY DEFINER retains its fixed search path. Migrations 14 and 15 are now frozen separately
in the reviewed SQL snapshots; this correction changes migration 17 only.

Owner ruling 3 on issue 141 (2026-11-03) replaces the retention above: migration 24 adds append-only
`run_original_purges` (artifact, holder, owner, epoch, raw SHA-256, time) and replaces the `run_originals` append-only
trigger with `hub_guard_run_originals`, which allows a DELETE only by the table owner and only for a row whose removal
is already recorded. `hub_purge_personal` records and removes every independent copy of the purged epoch's originals
whose holder is not a team knowledge source (`hub_run_citations`), before it finishes independent objects and clears
payloads; `hub_finish_independent_objects` skips purged targets. Records and their digests are unchanged; the
capture simply reads as absent afterwards. `PgPersonalPayloads.purgedRunOriginals(run)` returns the metadata of the
removed copies a run holds for callers that already authorized the run. Runtime has SELECT on the new table and
EXECUTE on `hub_run_citations`; mode pre-checks count copies and affected runs. Account-epoch run inputs and frozen
pack files keep their independent holders. Member deletion (ruling 4) appends a hand-over of private pack versions
to the deleting administrator through a hook registered by the packs package, inside the `prepare` transaction.

### Sync mode receipts and access-token authentication (decision 138, step 5)

Migration 18 adds append-only, content-free personal_sync_mode_operations, keyed by account/epoch/operation. The
full request identity binds replay to the same intent; a cached old purge result cannot purge a later epoch. Mode
pre-check proofs include native state, staged object/session/operation metadata and current grant/share observations.
A grant or staged batch invalidates a proof even when no native content head moved. Unpersisted read-only share checks
are reported as unknown, not zero. Purge, receipt and mode audit commit in one transaction. Re-enable uses the existing
owner-defined hub_resume_personal with a new UUID; runtime still has no UPDATE on personal_spaces, and receives only
SELECT/INSERT on mode receipts. Migrations 14 and 15 remain frozen, and migration 17 keeps its inlineable reader.

The principals port now distinguishes access Bearers from password-console session credentials and returns the
server's token/OAuth-client IDs for auditing, without exposing token values. Existing internal console authentication
is unchanged. Member sync metadata rechecks the current actor's enabled/admin role and exposes mode/time only.

Console performance reads use an asynchronous, read-only scope. Verified digest reads and indexed pages coalesce into
native batches; cached results are deeply immutable and shared in one scope. Callers editing a record must first make a local copy. Explicit transaction reads bypass the scope. Scope closure, writes
through the adapter and failed reads invalidate or evict their entries. A failed batch retries its members individually,
so one corrupt sibling cannot hide healthy records. No authorization value survives a request or an escaped adapter.
`runCandidates` orders contract ASCII headers by `(started_at, run)` before engine checks; the original text is still
verified. Its SQL-only projection masks escaped NUL outside those headers because PostgreSQL JSON extraction otherwise
rejects valid unrelated parameter strings. This is not a visibility port. No migration or record format changes.


Knowledge list candidates can read only the canonical entry timestamp header, before the service hydrates the visible
page. The header query neither grants access nor returns content; equivalent noncanonical text falls back to the existing verified parser without rewriting it. Citation counter batches retain distinct-record union,
kind/time filters, caps and unknown-at-cap semantics. Request-scoped counter reads coalesce; transactions still bypass
memoization. Header NUL handling and counter equivalence have real-database regressions. No migration is required.


Member metadata batches read only the authorized identity set supplied by callers. Token rows retain their original
ordering and revocation metadata and exclude console sessions; no bearer value, token digest or password material is
selected. Client names batch separately. Assignment batches retain each index scope's original append order, latest
triple, expiry test and sorted terms, including complete history beyond a single record page. Authorization store reads
reuse verified pages only while a read scope is active; writes and explicit transaction reads still use their original
boundaries. Regression coverage includes 5/20 members, revocation, expiry, console-session exclusion and metadata shape.

Source reads now reuse the same readonly record scope for distinct digest lookups. A separate explicit readonly port
memoizes source/readability decisions and the current viewer only during that scope; exact capture, producer and reader
remain in the key. Every new proof retains scan/tier/provenance checks and object-byte integrity. The memo stores only the source choice and its verified metadata; byte arrays stay outside it and are read into caller-owned buffers. Administrative and ingestion identity checks remain fresh, and later requests observe revocation/disable.

Independent review hardening: memo arguments accept finite primitive/undefined values and plain JSON trees only. Keys
explicitly distinguish null, undefined, omitted fields and -0. Sets, Maps, functions, symbols, bigint, nonfinite numbers,
custom prototypes, proxies, accessors, symbol fields and cyclic/shared graphs bypass memoization and call the original
method; key construction does not invoke getters or toJSON. Proxies are scoped by the port and its exact method set
(order/duplicates do not matter); specialized record-store views have a separate namespace. Symbol methods retain identity.
`memoReadValue(owner, key, loader)` caches a trusted read by an explicit JSON data key; its loader is control flow, never
a port data argument. The engine's full input snapshots remain unchanged. This keeps the round-2 derivation cache without
making an exception for functions passed as method arguments.

Intercepted scopedRecordStore put/addIndex/withTransaction operations clear the current scope's memos. Account role or
activation changes, member deletion prepare/finish, personal purge and sync-mode changes additionally retire a shared
request generation. Retained adapters bypass the retired memo; outstanding reads reload their original frozen arguments
before returning, and nested scopes share the retirement generation. A later nested scope cannot retain a pre-deletion
proof when an older parent performs deletion. Failed destructive operations conservatively retire the generation too.
Other raw service writers are not universally hooked: finish the outer scope before those writes, then start a fresh
scope. A nested withReadScope normally reuses its active parent and is not a general invalidation barrier. Console POST
actions remain outside the GET scope; no cross-request authorization cache is introduced.

### Batched reads over personal payloads

All native indexed batches, candidate headers and counters use the same hub_read_records() logical view as scalar
reads; purge and independently run-held originals keep their existing semantics. Physical append positions remain
physical positions for cursors/watermarks. Header counting compares the expected space and reader's sync-private
visibility before paging; selected bodies still pass integrity and service authorization checks.

Object get() coalesces only simultaneously queued I/O, detaches the queue before any await and retains no completed
bytes or authorization result across calls. Files keep priority. Missing files use one SQL batch with the former
fallback precedence: independent run bytes, then independently held bytes, then an active personal owner/epoch payload,
then cleared-versus-missing
registration handling. Every returned byte stream is hashed; a bad sibling falls back to isolated reads and cannot
hide healthy bytes. Returned arrays are detached per caller. This trusted byte port grants no access: callers still
use exact source/capture and read-tier guards. Explicit transaction reads bypass coalescing and use the caller transaction,
including its uncommitted private objects. New reads recheck purge; no cross-request authorization cache is added.

Memoized method arguments are copied synchronously at admission, after plain-JSON eligibility/key validation and
before the deferred method or batch can run. Find/count batches and scalar fallbacks consume that same snapshot;
mutating or reusing the caller's query cannot change an existing proof under its old key. Unsupported arguments and
transaction calls still bypass memoization. Trusted memoReadValue loaders remain responsible for their captured inputs;
queryRead uses the same validated argument snapshot for its complete key and loader input.

Find keys cover the entire validated query, including future JSON fields. Known default aliases remain normalized;
top-level field order is canonical for this field-based API. The batch and fallback receive exactly that normalized
snapshot, so a new field cannot influence execution while being omitted from the cache identity.
## Member deactivation and committing account locks

`principals.lockActive(by, tx, owners)` re-reads the actor and any personal owners in the caller's transaction, takes
`FOR SHARE` user-row locks in stable id order and returns the actor's current role. Missing/disabled accounts are the
same `AccessError`. The locks persist through commit/rollback and conflict with `setDisabled`'s existing `FOR UPDATE`.
Knowledge, source, memory and personal-pack writers take their business locks before the account boundary. Thus a
completed deactivation defeats an older queued request; an already-authorized committing transaction finishes first.
No new table, migration, advisory namespace or process-wide freeze queue is introduced. User history remains append-only.

Deactivation preserves private records, grants, captures and tokens. Authentication refuses disabled accounts; restoration
re-enables only still-live tokens and current grants. Closed console sessions and revoked tokens are not revived.
`sourceForRun` also refuses grant-based access through a disabled personal workflow owner; the run's own reader authority
and the engine's frozen internal evaluation remain separate. Synthetic concurrency tests observe the waiting PostgreSQL
row lock rather than inferring lock order from a delay. No personal purge or sync path is implemented here.

### Capacity ledger across personal sync and native writes

`historyUsage`, `chargedBytes`, `safeBytes` and their aggregate types are exported through `api.ts`. The ledger reads
verified logical record bodies and exact source sizes, never their historical cumulative counters. Knowledge and sync
admission share this implementation; `personalSync.usageForSpace` adds the existing scoped transport ledger without
creating a personal root or exporting a snapshot. It is an internal metadata port: callers enforce owner/admin access.
The epoch is part of native version metadata before its fixed-point charge is calculated. No migration or additional
pack charge is introduced by this integration.

### Permanent member tombstones and deletion coordination

`memberDeletions.preview/prepare/finish/status` is the administrator-only metadata port. Preparation checks a stable
manifest under the space lock, the principals package's existing administrator-set lock and committing account locks.
It permits a disabled target but never removes the last active administrator. `deleted_at` seals the identity, removes
its password hash and revokes tokens; SQL guards prohibit restoration and resuming a deleted personal scope. Names
remain in the tombstone/history, while a partial unique index lets a new account reuse a login name with a different id.

Migration 19 additionally encapsulates inline personal attribution records using the original logical digest. The
conversion window requires the real table owner and the unrecorded migration, accepts only attribution capsules with
exact ownership/proofs, and cannot change other row columns. Closed epochs stay closed. The runtime role receives
only SELECT on deletion intents and narrowly defined function execution, with no new UPDATE/DELETE grant.

Completion first drains the existing durable object retirement, then calls the same `hub_purge_personal` function and
appends a digest/count-only receipt in one transaction. Failure leaves a sealed identity and resumable intent, not a
completion receipt. Self-deletion can finish its already authorized operation; a new operation still requires a live
administrator. Unscoped private packs/originals refuse deletion until their payload preparation is complete. The public
record-reference reader exposes neither deletion receipts nor team attribution credentials; status is the dedicated
administrator metadata boundary. Private pack/frozen-holder cleanup and the guarded console/CLI path use the same
coordinator, as detailed below.

### Account-owned installs and independent frozen holders

Migration 20 adds a non-sync account epoch in the same personal payload store for private pack versions, grants,
retirements, transfers, file captures and ordinary private uploads/sole-reader observations. It preserves every logical
record body/digest; ordinary uploads gain no `personal_scope` field and keep their run declaration semantics. Local-only
mode purges its sync epoch while keeping account-owned installs; permanent deletion uses the same purge core for both.
The owner-only, once-20 inline transform cannot be enabled by the runtime role and never reopens migrations 14/15.

Actual frozen run namespaces/digests and dependency locks retain exact version bodies and objects before a personal
link is removed. Team sources and independent equal-byte owners remain separate holders. Custody never creates an ACL:
current public namespace resolution still rejects the deleted owner. Extraction holds the account row only while writing extracted files; deletion retires unheld caches and private name/external-object lookup values durably. A cleanup failure
leaves the tombstone and same-operation recovery intent, without a completion receipt.

Both local-mode purge and member deletion preserve a minimal team attribution credential only after checking the full
private declaration/registration/capture and exact team copy. Credentials carry no private paths, names or original text;
invalid joins do not manufacture a declaration. The logical record view stays an inlineable invoker function, with
indexed digest and frozen-holder lookups. Runtime grants for the additional holder tables are SELECT only.

Migration 21 freezes ordinary upload declarations at the actual run insertion boundary and extends independent
capture retention to the reviewed typed storage graph. A self-asserted declaration on a personal-space capture never
becomes a frozen permission. Pre-publication cache ownership is journalled before bytes appear; writing holds the user
row until staging is complete. Deletion includes failed/unpublished cache digests, and shares the same durable cleanup
across the personal and team extraction roots. Its journal stores only identity and digest and adds no capacity charge.

### Deletion integrity and the narrow removable-index exception

Migration 22 refuses deletion when an existing run's exact private workflow or dependency holder cannot be verified.
A new independent holder or team share invalidates the application's read-only pre-check even if private counts stay
unchanged. Migration 23 freezes every column of a tombstone, and token revocation is one-way for all accounts: neither
the original revocation time nor its actor can be cleared or replaced. No runtime grant is widened.

The deletion owner function now derives the canonical digest manifest and all six counts from the database under the
member row lock, and refuses caller values that differ. Its helper is owner-only, schema-qualified and pins pg_temp last;
the runtime cannot call it to inspect arbitrary private scopes. The helper hashes the same fixed-key manifest as the
application and does not add unrelated content-integrity scans.

There is a deliberate, narrow exception to the append-only record-index invariant introduced in migration 20.
The table owner may remove artifact.object rows only after their personal binding's epoch has been purged, including
local-only mode purges. It may remove personal.pack.id, personal.pack.grant and personal.pack.retired rows only for a
purged binding whose member has a deletion intent and permanent tombstone. Other index keys and record envelopes remain
append-only. The runtime still has no DELETE or UPDATE grant on record_index; the owner-defined purger performs only
these scoped removals. Regression tests exercise local and deletion purges, reject runtime deletes, reject owner removal
before a purge, and reject removal of an unrelated index key after a purge.

Deletion previews expose display-only scope_counts separately from the unchanged technical audit counts. Knowledge and
memory count scoped content versions; originals count exact source captures, excluding only captures explicitly named
by scoped private pack file maps. Same-byte independent uploads still count as originals. Attribution and archive rows
and private pack versions retain their actual scoped counts. Only private-version metadata is loaded to classify file
captures; no new content hash validation is added. Display counts are not mutation inputs, purge manifests or persisted
receipt fields. The existing owner-function audit recomputation and purge boundary are unchanged.

### Bounded pre-publication work

Private publication and promotion pre-checks share a process-local admission queue on the records kit: two checks at
once and one per member, including across registry instances. Waiting and sandbox samples own no database connection.
The extraction callback alone holds the member row; journal insertion commits first so crashes remain recoverable.
Direct extraction has its own two-slot, one-per-member bound, leaving eight of the normal ten pool connections available.
After sample checks, current account eligibility is re-read, and publication/promotion retain the committing account
lock. Deletion can seal an account during a slow sample without waiting for a sandbox or allowing later cache revival.

### Indexed upload declaration freezing

Migration 21's run trigger and one-time backfill first select `knowledge.space.source_hash` index candidates by the
capture SHA-256, then decode only those logical bodies. The materialized candidate boundary keeps unrelated source
bodies out of per-upload parsing. Exact capture identity, personal/team scope and the run's sequence boundary remain
required; equal bytes alone do not freeze a declaration, and later registrations do not change an earlier run.
The owner explicitly allowed this in-place SQL correction before deployment; migrations 1–18 are unchanged, including
frozen 14/15. Migrations 19–23 are frozen from the integration PR onward; subsequent corrections append migrations.


Cache root registration marks shared team extraction roots separately. Deletion gives `.tmp-<digest>-*` directories in
those shared roots a 24-hour grace period, including independent publishers in another process; stale shared remnants
remain removable. Private roots have no grace: even fresh failed/unpublished private trees are removed after the account
is sealed. Published team and exact frozen-run caches still follow the existing independent-holder checks.


Staging admission also bounds waiting work: at most two queued jobs per member and eight in the records kit, in addition
to its two running jobs (one per member). Overflow rejects immediately with the existing `LimitError`, no protocol code,
and a bounded busy message. Refusal owns no connection or queue entry; completing/failing work releases its slot.

Exact historical capacity recomputation groups admission deltas by record identity, hydrates at most 512 entry/source
bodies per batch, and batches their exact capture metadata separately. Deduplicating I/O does not deduplicate charges:
removal and re-addition still counts each admitted delta. Root metadata, memory history and integrity refusals retain
their original rules; stored cumulative counters remain untrusted. This keeps sync-state and console capacity reads
from issuing one query per historical version, without holding every historical entry body in one new live batch.

Team knowledge and memory use the same verified historical capacity ledger as personal spaces. Team versions are no
longer omitted: added entry registrations and exact capture sizes are charged along with version metadata and memory
history, using bounded batches rather than trusting cumulative counters. Quota records accept the existing team space
identifier as well as account ids. This change adds no tables, migration, runtime grants or mutable ledger authority.


### Frozen request results (console performance follow-up A)

A read scope freezes each cached JSON result deeply in place before it resolves the first caller. Every subsequent
caller receives that same immutable value. Arrays and nested records reject writes under ESM strict mode. Native Map/Set
slots cannot be protected by Object.freeze alone: the scope freezes their shell/children once and exposes one frozen
readonly view backed by one private collection snapshot. Borrowed native mutators and forEach callbacks cannot expose
or change that backing. It is not copied per caller. Mutable binary buffers stay outside the memo; artifact reads cache
the exact permission/source choice, then obtain caller-owned bytes through the unchanged integrity-checked object port.

Argument validation, snapshot and key encoding share one descriptor walk. Primitive arguments are reused; supported
plain JSON objects are snapshotted once at admission and that snapshot supplies both the identity and the deferred
method input. Known deeply frozen JSON argument roots can reuse their encoding within the request; shared/cyclic graphs,
proxies, accessors and the other unsupported argument types still bypass memoization. Find normalizes known defaults
before the single encoding and still includes every executed future field. Engine derivations use the same snapshot
path instead of a second stringify/parse cycle. Failed entries are evicted and writes/transactions retain their guards.

Record verification reuses only an exact normalized raw envelope (claimed digest, id, kind, schema, provenance,
created_at and body text) inside the active read scope. A changed raw body or metadata must be verified again rather
than borrowing the claimed digest's proof; failures are not cached. Explicit transaction readers bypass this cache,
intercepted writes clear it, and every new request hashes again. Noncanonical fallback and personal-payload loss/purge
checks remain in force. No digest-only, principal or authorization cache survives the request.

### Frozen results and destructive generation retirement

The frozen-result memo and the deletion generation share the same read scope. Each memo/port/batch delivery checks
whether its captured scope was retired after its await; a retired hit reloads through the raw port using the original
call-time argument snapshot. Frozen values and getMany priming cannot revive an old generation. Record-verification
memoization also bypasses retired scopes, including children invalidated through their parent's shared generation.
A later withReadScope creates a fresh generation with its own immutable-result and exact-envelope caches. Values
already delivered before retirement stay immutable; retirement prevents their reuse by subsequent reads rather than
rewriting references a prior caller already holds. Parameter restrictions, ordinary write invalidation and transaction
bypasses retain their existing behavior. Member-deletion, deactivation, purge and pending-result regressions cover this
boundary alongside the frozen-cache-hit and engine-proof regressions.

### Token and invitation issuance records (model 38, decision 136 ⑫)

The integrator, as contracts owner, approved the model change on 2026-11-04. Model 38 adds one record kind,
`token_issuance` (`token-issuance@1`, `contracts/src/tokens.ts`), and one R01 vocabulary axis, `token_action`
(签发 `issue`, 使用 `use`, 吊销 `revoke`); R01 R[12] states the rule. One kind with an action field follows the
precedent of `knowledge_space_grant` with `knowledge_grant_action`, and keeps the record name the console interface
document had asked for (“令牌签发”). The subject is told apart by which id the body carries (`token` or `invitation`),
so no second axis is needed. The body is a closed union of four shapes; since decision 212 (2026-12-02) retired
invitation codes nothing writes the two invitation shapes, and the records written before stay as they are:

| Action | Body |
| --- | --- |
| token `issue` | `token`, `user`, `by` (null only for the bootstrapped first administrator), `at`, `label`, `client` (`cli_…` or null), `console_session`, `expires_at` (console sessions only), optional `scope` (`token_scope[]`, model 90: written when non-empty) |
| token `revoke` | `token`, `user`, `by` (the holder itself for a revocation by value, RFC 7009), `at`, optional `member_deletion` (the deletion's `operation_id`) |
| invitation `issue` | `invitation`, `user`, `by`, `at`, `expires_at` |
| invitation `use` | `invitation`, `user`, `client`, `at` |

No body holds a token, an invitation code, or the SHA-256 of either. `appendTokenIssuance` (`token-issuance.ts`) writes
the record with `provenance: observed`, `created_at` equal to the body's `at`, unique key `<id>:<action>` (each action
happens at most once per token or invitation; a second write is an `IntegrityError`) and index entries
`token.issuance.user` and `token.issuance.subject`. It is called inside the transaction that changes the row:
`#issue` (bootstrap, `issueToken`, console sessions), `revokeToken`, `revokeTokenValue` (now one transaction),
`#revokeSessionTokens` (the console sessions, plugin logins and tokens handed to the model that a password change, a reset or disabling the account revokes, one record each). A refused change writes nothing, and a failing record write rolls the row change back
(`token-issuance.test.ts`). `PgPrincipals` takes the kit's record store; constructed without one, it writes through a
store on the same database, so no caller can skip the records. A search of the TypeScript sources finds no other INSERT
or UPDATE on `tokens`.

Not recorded, by design: the OAuth consent and the authorization code live in process memory; what they decide
reaches the store only as a token `issue` with its client. A token's every use still only refreshes
`tokens.last_used_at` (at most once a minute); a record per request would repeat the call log.

Member deletion: migrations 19, 21, 22 and 23 revoke a deleted member's live tokens inside
`hub_begin_member_deletion`, and applied migrations never change. No new migration is needed: `PgMemberDeletions.prepare`
already holds the member row `FOR UPDATE`; it then locks the member's live tokens `FOR UPDATE` (a new token needs the
member row, a concurrent revocation the token row, so the set cannot change), calls the function, checks that exactly
those tokens now carry the deletion's time and actor, and appends one `revoke` record per token with `member_deletion`
set to the operation id, in the same transaction. That id is the unique key of the later `member_deletion` record, which
links the two. A repeated `prepare` of the same operation returns before revoking and writes nothing.

The token handed to the model (R01 R[16], decision 213). A row of `tokens` is one when it has the label `发给模型的短期令牌`
(`MODEL_TOKEN_LABEL`), an end (`expires_at`) and is no console session; `issueModelToken(by, client, calledWith)` is the only path that
writes one, and `authenticateAccessToken` says so (`model`) when it comes back. `calledWith` is the id of the token the call came
with: it is read `FOR SHARE` where the new token is written, so a token revoked meanwhile (its revocation takes that row `FOR UPDATE`
and then ends the tokens handed to the model) either comes first and nothing is issued, or finds the new one and ends it. A token
handed to the model ends in four ways:

- by itself, twelve hours after it was issued: it is not marked revoked, the `issue` record names its end, and it is not listed
  any more (`tokens` and `tokensMany` leave out every token past its `expires_at`, revoked or not, so that no page and no
  `token list` shows it as a live client);
- with a token it was handed for: `revokeToken` and `revokeTokenValue` end **every** live token handed to the model for the account
  when the token they revoke is neither a console session nor itself a token handed to the model, in the same transaction, one
  `revoke` record each (`by` as for the token revoked). The table has no column that says for which token each was minted, and
  adding one would need a migration, so the effect is wider than it has to be: the next start_run of a client that still has a
  token of its own hands it a new one, and the Hub's in-process memory of what it handed out is checked against the table each time
  (`tokenIsLive`), so it never hands out one that ended;
- with the login: a password change, an administrator's reset and disabling the account end them with the console sessions and
  plugin logins (`#revokeSessionTokens`), one record each; enabling the account again does not bring them back;
- with the member: member deletion revokes every live token of the member, these included, as above.

`tokenIsLive(authorization)` reads whether an access token is live without recording a use of it: the Hub's own check of a token it
handed out must not look like its holder's calls in `last_used_at`.

History before model 38 is not backfilled: issuance and revocation before this change are recorded only in the
`tokens` rows (`created_by`, `created_at`, `revoked_by`, `revoked_at`), which remain the record for that period;
the invitations of that period went with their table (migration 7). The console and the CLI still read token lists
from those rows, unchanged. Records are read through the existing administrator-only branch of the record reader; members cannot
read them by `rec:`.

## The masking dictionary (B02 R[11], decision 159)

`masking.ts` keeps the rules an administrator sets for what the Hub replaces in a business system's answer. The
dictionary is one content-addressed definition (`masking-dictionary@1`, canonical JSON in the object store) put in force
by a resource configuration with the object `masking-dictionary` for the whole Hub: every change is a new definition
and a new decision, the history is the chain of decisions, and there is no table, record kind or permission kind of its
own. `set` replaces the rule of the same name where it stands or appends a new one, `remove` drops one; both need an
administrator and a reason, and `set` checks the rule first (`contracts/src/masking.ts`: the pattern compiles, does not
match the empty text and finishes quickly on long runs). `compiled()` hands the reader of a business system the
compiled dictionary and the digest of the definition in force; it looks for a newer decision after
`MASKING_REFRESH_MS` (two seconds), so a serving process uses a change made by the command line without reading the
dictionary on every answer.

A source artifact whose bytes were replaced carries `masking` (`dictionary`, the digest of the definition in force, and
`rules`, each rule that matched with its count; never what was matched). The store accepts it only on a read of a
business system and only with at least one rule; it takes part in the dedupe key only when present, so every other
ingest keeps the key and the record it always had. A copy of such an artifact into an archive keeps the mark.

## Shared permission and record-read implementation

`permissions.ts` owns `isAdmin` and run ownership visibility (`canSeeRun`). Role checks use the current account loaded
by the calling boundary; the helper does not authenticate an account or grant a system actor identity.
`record-visibility.ts` declares one exhaustive `RECORD_ACCESS` entry per generated record kind and the generic record-read
policy. Its ports require a current account, authorized run headers, source and contribution permissions, and the existing
request, result and submission checks. Dedicated space, memory and personal-pack records remain behind their own readers.

`runOfRecord` takes a stored record. Wrapped submission arguments must carry
`submission-received@1`; a canonical top-level run takes precedence. The shared modules are exported through `api.ts`; server/runs adapter changes require interface coordination. Until those callers adopt `mayReadRecord`, their existing implementations have not been replaced. No system account or environment variable is introduced.


## Teams and resource assignments

`PgTeams(db,store,objects,principals,authorizations,now)` implements the approved `RecordsKit.teams` interface.
`assign/*/TeamId` registers a team and binds canonical `{id,name}` bytes retained by ObjectStore. Members are the
latest active `assign/UserId/TeamId` decisions; `teams` and `team_members` only project that history. Deleting a team
appends a revocation for every active member, pack and resource assignment, then revokes registration and removes projected membership; reusing its name creates a different ID. A revoked ID cannot
be registered again. Team writes lock user rows in ID order before the team and authorization locks.

Pack assignment accepts direct users and teams through separate wrappers. Resource assignment uses `resource_assign`
and accepts only a team or all enabled accounts (for business systems; environments keep `canUseEnvironment`). `canUseResource(userId,resourceId)` checks the current enabled account:
enabled administrators read all enabled shared business-system resources by default without an extra `resource_assign` grant (revised R01 R[2], R[13]), while non-admin members require a team or `*` grant and disabled/deleted accounts receive `false`. A single SQL permission snapshot collects the
current account, direct decisions, team registrations, membership decisions, team grants and pack audiences. The same
snapshot drives `canUse`, `packs`, resource grants and pack-user sharing. Batch pack/user queries use that implementation.
It holds the decisions on `assign`, `resource_assign` and `share`. What an account published and how a resource is configured
is asked of the records.
Frozen runs, remote work and stored results are not cancelled or rewritten by team withdrawal.

Wiring the kit's `teams` member belongs to the index.ts owner. System actor identity remains undecided; no new account,
configuration or administrator bypass is introduced. Separate per-team knowledge spaces are outside this implementation.

## 2026-11-14 今晚的升级边界

集成者当日 14:57 重新裁定：原 M2/C2 显式预检、文件和摘要应用的方案不进入今晚版本。今晚继续只使用版本 1 基线，已有库不需要运行额外迁移命令；原工作流授权、预订、血缘与互斥规则继续执行。原候选源码与合成验证留在独立设计分支，不作为今晚启动或自动升级保证。

下一版设计须满足：安装和重启的一步自动升级、需要决定时运行维护页面、保留正在进行的运行和预订、普通分配中显示保留权限、改数据前说明实际回退限制，以及不要求管理员处理内部编号。读取旧数据和保留相同授权语义是两件事；旧严格程序拒绝新增迁移，忽略新限制的旧程序也不是安全的权限回退目标。跨重启远端测试执行的保活与恢复仍需专门实现，不能用清场替代这项保证。

## Call-log session filter (decision 180)

The existing call-log query accepts an exact declared session id. On this line the session filter reads the call log without a dedicated index and no migration is added, so the 2026-11-14 boundary above holds as written: the migrations are the version 1 baseline alone. The session indexes are left to the next schema migration.

## Records of the older vocabulary are read in the current one (decision 206, model 97)

A record written before model 97 keeps its stored bytes and its digest: nothing is migrated, rebuilt or rewritten, and a read writes nothing. `verifiedRecord` (`store.ts`), the one place every read of the store passes after the digest is checked, converts the bodies of the kinds `claim`, `run`, `submission`, `validation_result` and `action` (schemas `claim@1`, `run@1`, `submission@1`, `validation@1`, `action@1`) with `upcastRecordBody` of `contracts/src/stored-vocabulary.ts`, which owns every old-to-current table. `StoredRecord.body` is the current reading; `StoredRecord.stored_body` is the body exactly as stored and is present only when `body` is a conversion (what a digest was computed over is `stored_body ?? body`: `rec:` resolution in `hub/runs/engine/readers.ts` hands it to refs). A body already in the current vocabulary, a kind or schema the model did not touch, and a `result_summary` come back as stored (a summary of the older shape is a projection: its readers work it out again from its result). A body that holds both vocabularies, or an old value the body cannot decide (an `unchecked` layer without its reason, an `unknown` verdict without one), is refused as `IntegrityError` with `RECORD_VOCABULARY_UNREADABLE` (model 98; `StoredVocabularyError.code`, `stored-shapes.ts`, `vocabularyRefusal`): it names the record and says what to do. The code is the registered one for exactly this refusal; model 97 used `SOURCE_INTEGRITY_UNPROVEN`, the nearest code registered then. `stored-shapes.ts` also converts the objects kept outside the record table: `currentProjection` (the report object a dispatched job stores) and `currentExecutorDefinition` (an executor definition or its source). `circle-hub records verify --shape` (`hub/server/records-shape.ts`) reads the converted kinds through the store and checks them against the current shapes.

## Shared judgment premises in dispatch reports

When a row has the same judgment list as its job, the report stores the full list at the root and writes
`{"$ref":"#/judgment_premises","sha256":"…"}` at that row's `judgment_premises`. The digest covers the canonical list.
Rows with their own lists, including reused rows, keep them. Rows without premises still have none.
`currentProjection` verifies the report digest, the exact pointer, the list digest and the claims before restoring the list for
the existing readers. The stored source bytes and their SHA-256 remain unchanged on read. Old inline reports remain readable.
A Hub that only accepts an array in the row cannot validate these new reports. The job list and validation claims keep their
existing shapes. This optimization applies to the report object, leaving round actions and validation records unchanged.

## The protected configuration snapshot and what it refuses (decision 212)

`configuration-snapshot.ts` exports and restores the configuration of a database as one snapshot (`circle-hub-configuration-snapshot@1`; the server writes it into a private file, `protected-deployment@1`). The snapshot carries the list of applied migrations of the database it was exported from (version, name and checksum of each). `validateConfigurationSnapshot`, which `restoreConfigurationSnapshot` runs before it writes anything, refuses in this order: a header that is incomplete or of another format (`受保护配置快照头不完整或格式不符；请用当前版本重新导出`); a migration list that is not this version's (`受保护配置快照的迁移登记与当前版本不一致，不能恢复；请用当前版本重新导出，或用部署定义文件恢复`); the authentication part, a strict object of `users`, `user_history`, `oauth_clients` and `tokens` (`受保护快照的账户或认证字段不符合当前结构；请用当前版本重新导出，不能恢复这份快照`); then the closure.

The comparison of the migration list needs to know nothing of what changed between two versions: a snapshot exported under another list is refused as a whole, whatever its other parts hold, and this version does not convert it. That is what happens to every snapshot exported before migration 7 (`drop_invitations`, decision 212): its list lacks that migration. Its authentication part still holds `invitations`, but that part is not what refuses it, since it is read only when the migration list is this version's (`configuration-snapshot.test.ts` builds such a snapshot and shows both refusals). What to do is the same as for any snapshot of another structure: export again with this version, from a database migrated to it (a keep-config reset exports a new snapshot each time it runs), or restore from a deployment definition (`circle-hub export`, then `apply`; it holds no password, token or secret value). The server wraps these sentences: `applyProtectedConfiguration` (`cli-apply.ts`) answers 受保护配置文件校验失败，未调用配置恢复 and names the way out (archive and initialize, or the deployment definition file; during a reset, the checked backup the reset restores), and a stage of a reset says only which stage failed (`reset/operation.ts`).
