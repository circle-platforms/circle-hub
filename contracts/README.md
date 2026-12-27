# contracts

The shared vocabulary, codes and shapes of the Hub. Every other package depends on this one; it depends on nothing but `zod`.
Import from `contracts/api.ts` (it re-exports `contracts/src/index.ts`).

## The single-source rule

Two files are the only sources:

| Source | Holds | Owner |
| --- | --- | --- |
| `contracts/model.json` | the cause model: 74 elements, vocabulary axes, protocol codes, IEEE 1044-2009 anomaly classification, reference forms, record kinds, pack file names, display order, `version` | the model author; changes go through the integrator |
| `contracts/codes.json` | core violation codes `core.<interpreter>.<name>` with Chinese `when` and `fix` | contracts |

`tools/gen-contracts.ts` turns them, together with the zod shapes in `contracts/src`, into `contracts/generated`:

| Generated file | Content |
| --- | --- |
| `vocabulary.ts` | per axis: `NAME` (codes), type `Name`, `NAME_LABEL`, `NameSchema` (zod enum), `isName`; `AXES`, `labelOf(axis, code)`, `axisLabel(axis)` |
| `protocol-codes.ts` | machine tables only (no prose sentences): `PROTOCOL_CODE_NAMES`, `type ProtocolCode`, `isProtocolCode`, `CALL_ERROR_CATEGORY_BY_CODE`, `callErrorCategory`, `CORE_VIOLATION_CODE_NAMES`, `type CoreViolationCode`, `CORE_VIOLATION_CODE_INTERPRETERS`, `isCoreViolationCode`, `RECORD_KINDS`, `type RecordKind`, `PACK_FILE_PATHS`, `MODEL_VERSION` |
| `protocol.ts` | human sentences & layout (`PROTOCOL_CODES`, `CORE_VIOLATION_CODES`, `REFERENCE_FORMS`, `DISPLAY_ORDER`, `formatCallError`), re-exporting all symbols and types from `./protocol-codes.ts` for backwards compatibility |
| `tools.json` | the six MCP tools: name, title, description, input and output JSON Schema (2020-12), annotations from `annotationsFor` |
| `schemas/<name>.v<major>.schema.json` | JSON Schema of every shape in `SCHEMA_REGISTRY` |

Format skill packs mirror only their declared protocol-code subset (`SKILL_PROTOCOL_TARGETS` in `tools/gen-contracts.ts`) into `functions/generated/protocol.ts` as `PROTOCOL_CODES` (tuple of code names) and `ProtocolCode`, with no `when`/`fix` sentences and failing contract generation/checking if a pack throws or references an undeclared code.

Read the model with `node tools/show-element.ts B01 w08` (ids are case-insensitive), `--list`, `--vocab [axis ...]`, `--pending`.

## What must never be hand-written

- Anything under `contracts/generated/`. Edit a source and regenerate.
- An enumeration of a vocabulary axis, or one of its labels, anywhere in the repository: use `NameSchema`, `NAME`, the type `Name`, `isName` and `labelOf`. A subset is written as `NameSchema.extract([...])`, which the compiler checks. Per-value behaviour is a table typed `satisfies Record<Name, ...>`, so a new value does not compile until it is placed (`URI_TAIL`, `PartitionItem`, the terminal rules, the effect reach of `annotationsFor`).
- A protocol code, a core violation code or a record kind: use `PROTOCOL_CODES`, `CORE_VIOLATION_CODES`, `RECORD_KINDS`. A missing code is added to `model.json` (protocol) or `codes.json` (core) on request. Pack codes are not registered here; they live under the pack name (`<pack>.<code>`) and are registered when the pack is published.
- MCP annotations: derive them with `annotationsFor`.
- JSON Schemas of tools or records, and reference URI patterns: use `ReferenceUri`, `Ground`, `referenceUriOf(...)`, `TreePath`, `ExternalObjectId`.

## Editing `contracts/model.json`

Only on the model author's decision. The generator refuses (exit 2, every problem listed) unless:

- each vocabulary axis has a snake_case `axis`, a `label`, an `owner` that is an element id of the model, and a non-empty `values` list of `{ code, label }` with snake_case codes and labels unique within the axis; no two axes render the same generated name, and no axis renders a name that `protocol.ts` or a module of the barrel (`contracts/src/index.ts`, `export *`) already exports;
- labels, `when`, `fix`, forms and display order entries are text without C0 or C1 controls or line separators (U+2028, U+2029); an axis label never contains `*/` (it is written into a doc comment);
- `formatProposals.references` lists exactly the schemes of the `reference_scheme` axis, in the same order, each with a `form`; every scheme needs a grammar in `contracts/src/reference.ts` (`URI_TAIL`), and every partition an item shape in `contracts/src/validation.ts` (`PartitionItem`), or loading fails;
- protocol codes are unique UPPER_SNAKE_CASE with Chinese `when` and `fix`;
- record kinds are unique snake_case; `packFiles` and `displayOrder` are non-empty arrays; pack file paths are unique; display order entries are non-empty.

Bump `version` when the meaning of anything changes; it is generated as `MODEL_VERSION`.

Owner decision 128 (2026-11-01) adds B05's `trial` action kind (尝试读取) in model 14. Connection trials remain `action`
records; connectors owns and validates their local `trial-report@1` body schema. No new record kind is introduced.

Owner decision 130 (2026-11-02) adds B07's derived `request_status` display axis in model 15. Waiting, overdue and answered
labels are generated; the axis changes neither the stored request schema nor its answer rules.
The owner's second-round approval adds R01's derived `account_status` in the same unmerged model 15: enabled and disabled
describe accounts; in-use remains a runtime-environment state. No permission or stored-account schema changes.

Owner decision 131 and workflow-rename item 1 set model 16’s `pack_kind` UI names to 工作流, 通用技能, 产品知识来源 and 业务系统接入. Codes and technical kind labels stay unchanged. Other user-facing text updated in this change: `list_task_packs` label 查询工作流, permission label 工作流分配, `SOURCE_UNAVAILABLE.fix`, `PACK_POLICY_DENIED.when`, and the closed-set core violation’s message. Protocol and record names are unchanged. The generator also refreshes four skill-function protocol mirrors; those contain the same model revision and messages, without handwritten pack-code changes.

Claude, coordinating under the owner's standing authorization for decision 131 (2026-11-02), approved the display-only
`pack_status` axis in model 16: published, retired, enabled and inactive reuse the catalog's existing state labels.
It changes neither records nor permissions. The same authorization covers updating the four generated skill protocol
mirrors and their release manifests: html-format/mindmap-format 1.0.3, xml-format/workbook-format 1.0.4.

Decision 131 phase 2 (task `kw-spaces.md`, 2026-11-02) sets model 17: product applicability is optional in K01;
shared personal/team space shapes add immutable entry, tree, version, source, grant and quota records. Five generated axes
cover space kind, verification state, search scope, grant audience and grant/revoke actions. The five `SPACE_*` refusal
codes describe capacity, invalid entries, credentials, in-run search and version conflicts. Legacy product records and
`tree:` addresses retain their format. New run summaries optionally lock team/personal roots; old runs need no added fields.
The six tools stay unchanged: `upload_file` accepts a personal entry or a private original, and `get_nodes` adds space reads
and standalone full-text search. Four protocol mirrors and release manifests advance to html-format/mindmap-format 1.0.4
and xml-format/workbook-format 1.0.5, with no business-code changes. Tests read versions through `repositorySkillVersion`.

The phase-2 security review (Claude, requested by the owner on 2026-11-02) sets model 18. It registers
`SPACE_RESULT_GROUNDS_PRIVATE` as the temporary admission guard until phase 3 checks all actual readers,
`SPACE_CONTENT_UNINSPECTABLE` for originals that cannot be completely scanned, and `SPACE_INDEX_LIMIT` for bounded search
projections. A team space version may have `by: null` for Hub directory registration; a personal version must still name
its owner. The four generated skill protocol mirrors advance with their manifests to html-format/mindmap-format 1.0.5
and xml-format/workbook-format 1.0.6; business code is unchanged.

Decision 131 phase 3 (decision 134, task `kw-share.md`, 2026-11-02) sets model 20. It registers merged/rejected sharing
status, the sharing receipt and four personal-pack record kinds, ordered sharing refusal codes and result-ground access
and withdrawal codes. Entry provenance, personal pack/skill namespaces and promoted team-run sharing fields are additive;
old records remain valid without them. Sharing receipts enforce owner and success/refusal cross-field consistency at
runtime. The six tools gain sharing, withdrawal and authorized pack-file reads without changing protocol names or adding
a tool. Generated skill mirrors/manifests are html-format/mindmap-format 1.0.7 and xml-format/workbook-format 1.0.8;
no skill business code changes. The phase-2 temporary personal-ground code remains registered for old receipts, while
phase 3 uses the complete current-reader rule.

Model 89 aligns the bot and external-identity contracts without changing the six MCP tools or introducing any new record kind. It renames `bot_model_protocol`'s axis label to `机器人模型协议` (retiring the former assistant wording), adds five generated vocabulary axes (`external_identity_action` and `external_identity_unbind_reason` under `R01`, `bot_secret_action` and `bot_secret_slot` under `D01`, and `bot_message_role` (`user`, `assistant`, `notice`) under `D06`) so `member-external-identity@1`, `bot-secret-change@1`, and bot message payloads derive their enums from `generated/vocabulary.ts`, and updates/expands `formatProposals.protocolCodes` to 12 `BOT_*` codes (`BOT_DISABLED`, `BOT_UNAUTHENTICATED`, `BOT_CLIENT_FORBIDDEN`, `BOT_NOT_FOUND`, `BOT_VERSION_INVALID`, `BOT_VERSION_MISMATCH`, `BOT_QUOTA_EXCEEDED`, `BOT_UPSTREAM_UNAVAILABLE`, `BOT_REQUEST_TIMEOUT`, `BOT_CONFLICT`, `BOT_BUSY`, `BOT_INVALID_REQUEST`) using `机器人` terminology, single-condition `when` clauses, and HTTP-aligned `callErrorCategory` values.

Model 90 (decision 194 item 4, 2026-11-24) adds the R01 vocabulary axis `token_scope` (`授权范围`, value `bot`: `允许使用机器人`), adds optional `scope` (`TokenScope[]`) to the `issue` shape of `token-issuance@1` (backward-compatible against `release/2026-11-23`; omitted unless consented so existing records stay valid), and records R01's rule that personal bot endpoints accept direct member tokens or OAuth sign-in tokens consented with `bot` while returning `403 BOT_CLIENT_FORBIDDEN` with `WWW-Authenticate: Bearer error="insufficient_scope", scope="bot"` otherwise.

Model 91 (decision 197 item 2, 2026-11-24) adds `R01.changes91` recording that standard MCP authorization advertises `scopes_supported: ["bot"]` (omitting `scopes_supported` per RFC 8414 3.2 and RFC 9728 3.2 when disabled) and renders/records `bot` consent only when a bot model is configured and enabled on the deployment, while personal bot endpoints return `503 BOT_DISABLED` (without `insufficient_scope`) to OAuth tokens carrying `client_id` without `bot` when disabled and `403 BOT_CLIENT_FORBIDDEN` with `insufficient_scope` once enabled; `MODEL_VERSION` advances to `91` in `generated/protocol-codes.ts` with no vocabulary, protocol code, schema, or tool change.

Model 96 (the owner, 2026-11-28) adds `D06 R[8]` and `D06.changes96`: the Hub may host generic components (standard MCP servers) in its own process, each at `/components/<id>/mcp` with what `/mcp` accepts of a caller (the member's own Hub access token, or the short-lived credential the Hub gives the member's bot host for him), the 401 challenge and the call log of `/mcp`, and the discovery document may list them as `components` (`id`, `title`, `endpoint` on the origin of the request). The Hub's `/mcp` keeps exactly its six tools. `D06 R[9]` (the integrator's decision of 2026-11-29, pending the owner's confirmation; decision 202) says what a hosted component may do for a member that only the Hub can: start runs in his name within a grant it declared (one pack and the values of one parameter), and have the Hub write the documents and the executor of an environment he registered, bound only to a verification program an administrator registered; an environment is one for the component, the booking, the compile and the dispatch. `MODEL_VERSION` advances to `96` in `generated/protocol-codes.ts` with no vocabulary, protocol code, record kind or tool change.

Model 97 (T21 test-standards alignment, ported onto the model of version 96 on 2026-11-29; the change was first made on model 93) unifies verdict, epistemic, delivery disposition, run phase, and IEEE 1044-2009 contracts: `verdict` adopts the TTCN-3 five-value closed lattice (`none < pass < inconc < fail < error`), `static_terminal` and `dynamic_terminal` are removed in favor of unified `verdict` + `layer` + non-masking `VerdictSummary`, `nature` becomes orthogonal `epistemic` (`verified` / `model_judgment`) alongside `confirmation_status` and `judgment_polarity`, `partition` and `task_result` split into `delivery_disposition` (`accepted` / `rejected` / `quarantined` / `pending`) and `run_phase` (`awaiting` / `held` / `completed` / `abandoned`), and V04 adds generated 1-to-1 `IEEE1044.*` `anomaly_code` and `ieee1044_detail` mappings in `protocol-codes.ts` / `protocol.ts` while preserving the 6 user-facing Chinese reasons in `attribution` (`uiLabelOf`). The current schemas accept only the new values; they keep no aliases for the retired ones, and what arrives over the wire (tool input, an executor registration, a pack's files) is refused when it uses a retired word. Records an older Hub stored are not rebuilt or rewritten (decision 206, 2026-11-29): they are converted when they are read, by one pure module, `contracts/src/stored-vocabulary.ts`, which holds the old-to-current tables in one place (the reason of an old `unknown` verdict, `unchecked` or `incomplete` terminal decides `inconc` or `error` through `REASON_VERDICT` in `validation.ts`; the provenance decides an old `nature: unknown`), decides by the position in the shape and never by a key name (the `verdict` of a scenario-fidelity audit step, "preserved" or "changed", is another axis and is left as it is), is idempotent, refuses a body that holds both vocabularies and one whose old value needs a fact the body does not hold (`StoredVocabularyError`, which the record store turns into `SOURCE_INTEGRITY_UNPROVEN` with the record named), and translates the pointer of a `rec:` reference into an older record (`translateRecordPointer`). The record store applies it to the kinds `claim`, `run`, `submission`, `validation_result` and `action` (the dispatch journal); the job report object and the executor definitions are converted where they are read; `result_summary` is a projection and is worked out again from its result. Pack content published before is not converted and is refused by name where it is used. `circle-hub records verify --shape` reads these records and reports how many were converted, already current and refused. `MODEL_VERSION` advances to `97`.

Model 98 (decision 206, the owner's rulings of 2026-11-29 and 2026-11-30) rewrites `B02 R[3]`, `B04 R[3]` and `R02` (the definition, `R[2]` and `R[9]`) and adds the element `K06`, a member's own knowledge base: his personal space, his knowledge bases and an upload no run has bound are his alone, an administrator reads them only when the member shares them, and a run that binds an upload lends it to those who may see that run. It registers the protocol code `RECORD_VOCABULARY_UNREADABLE` (`callErrorCategory` `temporarily_unavailable`) in `formatProposals.protocolCodes` of `model.json` (`contracts/codes.json` holds the core violation codes only) for a stored record that holds the vocabulary before model 97 and the current one together, or an old value whose current word the record does not decide; `StoredVocabularyError` in `contracts/src/stored-vocabulary.ts` carries it and the record store gives it where model 97 gave `SOURCE_INTEGRITY_UNPROVEN`. No vocabulary axis, record kind, schema or tool changes. `MODEL_VERSION` advances to `98`.

Model 99 (decision 212, the owner's ruling of 2026-12-02) rewrites `R01 R[12]` and adds `R01.changes99`: invitation codes are retired. The account of a standard authorization is the one signed in to the console, and the Hub issues, checks and takes no invitation code. `token-issuance@1` and the `token_action` axis are unchanged, so the invitation records written before (`issue`, `use`) are read as written; nothing writes new ones. No protocol code, record kind, vocabulary axis or MCP tool changes: `protocol-codes.ts` changes by `MODEL_VERSION` only.

Model 99 also adds `R01 R[16]` (decision 213, the owner's ruling of 2026-12-02): a start_run answer hands the model a short-lived token of the caller (`client_token` in `StartRunOutput`, with `token` and `expires_at`), his rights and no more, for twelve hours, so that a client which does not expand `%HUB_TOKEN%` for a command can run a pack's local tools and fetch them from `/local-tools`. A call made with such a token gets none, the same caller gets the same token while more than two hours of it are left, and its value goes into no record, log or run record. `client_token` is an optional output member, allowed only beside a started run; no input, record kind, vocabulary axis or protocol code changes. `MODEL_VERSION` advances to `99`.

Model 100 (decisions 221 and 222: the integrator's proposals of 2026-12-04, taken by the owner the same day) amends `D06 R[8]` and `D06 R[9]` and adds `D06.changes100`: the 401 challenge of a hosted component's endpoint names the protected-resource metadata of that endpoint (RFC 9728) instead of the metadata of `/mcp`, the authorization server takes the endpoint as the resource of an authorization request, and the token is the member's access token as before, taken at `/mcp` and at every component. A standard MCP client that cannot lend the sign-in of the Hub's entry to the component's entry signs in at that entry by the standard authorization. `R[9]` gains the unregistration of a member's environment: its owner or an administrator withdraws the registration of its name unless the environment is booked, the Hub disables the executor it made for the environment and takes it back from everybody it was shared with (the owner keeps it), and whether an environment is registered is read from the lease registrations when asked, like who holds it. No record kind, protocol code, vocabulary axis, tool or schema changes; of `contracts/generated` only the model version does.

Model 101 (decisions 230 and 231, the owner on 2026-12-07) amends `D06 R[1]` and `D06 R[7]` and adds `D06.changes101` and the vocabulary axis `channel_connection_state`: a deployment without a scan-login application can run the private chat channel, which then names a sender by the bot's own id; the bot gives a person nobody is bound to a one-time code (the channel's `bind-code` operation) that they type on the personal settings; saving the 企业微信 API configuration connects, and the console shows the connection state the adapter reports; with a scan-login application scanning stays, and both ways land under the same issuer. The display names of `channel` in `bot_secret_slot` and of `start_channel`/`stop_channel` in `bot_secret_action` change, not their codes. The fix of `CHANNEL_IDENTITY_UNBOUND` tells the member to get a code from the bot or scan. R[7] also records that the MCP server instructions name the product lines the caller reads, and that the bot's model is chosen from what the bot host lists. No record kind, protocol code, tool or schema changes; of `contracts/generated` the model version, the new axis, the display names and that fix text do.

Model 102 (decision 253, 2026-12-15) amends `K01 R[6]`: locking the current root stays the default of `start_run`; a run bound by run number to the results of earlier runs, through input slots declared `from_runs` (those read after the start included), locks the pair of roots those runs locked, the versioned root and the product-wide one, when those of them that locked a root of this product line are all runs of the same build and product pack version and all locked the same pair, and its target basis says so. The reason is on record in `changes102` of `K01`: a manual got a new revision while a compile of a day was under way, the version line got another root, and every run opened afterwards refused the results accepted on the earlier one. No record kind, protocol code, vocabulary axis, tool or schema changes; of `contracts/generated` only the model version does.

Model 103 (decision 254, the owner on 2026-12-16) adds `W03 R[9]`: of the knowledge of a product a workflow depends on the catalogs it is bound to and on the product pack; the rest of the tree, the manuals among it, is reference for the model and no condition of a run, so a change of it is no change of what a run depends on, and work under way is not refused, put away or made again for it. Bound catalogs are compared by what the checks of a workflow read of a member: its syntax, access level and native types, not its descriptive text. No record kind, protocol code, vocabulary axis, tool or schema changes; of `contracts/generated` only the model version does.

Model 104 (decision 255, 2026-12-16) adds `B03 R[10]`: a knowledge tree address whose root is not one the run locked is read at the same path of the roots it did lock. Where the entry it names stands there it is the same content and resolves there; where it does not and the address is the place of a quotation, the node at that path is read and the quotation holds when its words stand in it; an address used as grounds, with no quoted words, is taken only for the same entry; the contribution layer (`K03 R[5]`) and addresses of a root of a knowledge space keep their own rules. The reason is on record in `changes104` of `B03`: a run opened after a version line got a new root refused, whole, the plans of a batch whose references had been read in the root before and named content that had not changed. No record kind, protocol code, vocabulary axis, tool or schema changes; of `contracts/generated` only the model version does.

Model 105 (decision 256, 2026-12-16) amends `D05 R[5]`: a repeated `submit_result` is still answered from the stored result, but a result that refused the whole hand-in is that answer only for the release of the Hub that gave it. After another release is installed the same bytes are judged again; the submission is kept once, the earlier receipt stays, and no repair round is counted for it. The reason is on record in `changes105` of `D05`: a batch of plans refused under a rule the next release replaced went on getting the stored refusal. No record kind, protocol code, vocabulary axis, tool or schema changes; of `contracts/generated` only the model version does.

Model 106 (decision 257, the owner on 2026-12-16) adds an exception to `W06 R[4]` and one to `W06 R[5]`: a run whose deadline passes without an accepted submission is not delivered as not covered and its runner is not asked to dispose of it when a later run of the runner, opened with it as predecessor directly or through runs that took no accepted submission either, has an accepted result; and the maintenance that finds a run locked to a root other than its build's root now asks the runner nothing when the two roots differ only in what the run does not depend on (`W03 R[9]`). The reason is on record in `changes106` of `W06`: a batched compile opens runs that are checked in the runs that follow them, and a run of 26 cases left 184 requests nobody had to answer. No record kind, protocol code, vocabulary axis, tool or schema changes; of `contracts/generated` only the model version does.

Model 107 (decisions 258 and 260, 2026-12-16) amends `K01 R[6]` again and adds one optional member to the input of `start_run`, `knowledge_of`: a run that is opened later as another part of the same work (a later batch of one compile) names a run opened earlier in that work and locks the pair of roots that run locked, under the conditions of model 102 (same product line, build and product pack version, and one pair among all the runs it is bound to); where they do not hold, or the named run is of another product line or locked no root, the run is opened on the roots it would lock without the member and its target basis says which fact stood in the way (decision 260: a start is not refused for it). The reason is on record in `changes107` of `K01`: the recomposition run of a later batch is bound to no earlier run, locked the roots current when it was opened, and the plans of its batch, whose checkpoints and citations name the root the compile was opened with, could not be judged correct on another. `contracts/generated/tools.json` and the model version change; no record kind, protocol code or vocabulary axis does.

Model 109 (decision 364, the owner on 2026-12-20) amends `B04 R[1]`: a resource is configured with the content of the system pack it binds, by digest, and after a newer version of that system pack is published an enabled resource goes on reading through that content until it is moved to the newer version (a new resource configuration decision) or its version is withdrawn; creating a resource and enabling a disabled one still take only the version in use. The reason is on record in `changes109` of `B04`: after a load of a new version of the PLM system pack the resource that reads it stayed on the replaced version, which no longer resolved by name, and every read through it failed (the same on 2026-11-29). No record kind, protocol code, vocabulary axis, tool or schema changes; of `contracts/generated` only the model version does.

Model 110 (the owner on 2026-12-25; the integrator numbers the decision) says in which language a text is written. Every protocol code (`formatProposals.protocolCodes` of `model.json`) and every core violation code (`codes.json`) gets `english: { when, fix }` beside its Chinese `when` and `fix`; the generator refuses a code without it, or with Chinese outside a quotation in it, and writes both into `PROTOCOL_CODES` and `CORE_VIOLATION_CODES`. It adds `D05 R[10]` and `D05.changes110` (what a tool says to a model is English, what only people read stays Chinese, the English stands beside what is stored or thrown and takes its place in one spot before the answer goes out) and amends `D05 R[9]` (`formatCallErrorEnglish` makes the English sentence of a call error, as `formatCallError` makes the Chinese one), `displayRules[17]` (the model tells the user in Chinese what an answer says, adding and leaving out nothing), `displayRules[19]` (a text for a model uses the codes of the vocabulary, not its labels) and `displayRules[22]` (the words for an absent value are those of the console). The shapes only gain optional members: `ProtocolError.english` (`EnglishTexts`: message, fix, missing) and, in `ItemStatus`, `english` and `pointer` of a statement. It adds the vocabulary axis `resolution_kind` (`T04`, `T04.changes110`): `resolve_reference.expect` says what `text` is and takes `command`, `quotation` or `reference` alone. It was any text, and a word the Hub did not know counted as none given: in a compile of 2026-12-02 a client wrote the words to be checked into `expect` in 13 of 18 calls and was told `resolved` each time. A stored record and a pack of model 109 stay valid, and so does a client that gives `expect` one of the three or leaves it out.

`SERVER_INSTRUCTIONS` is what the Hub tells a client at `initialize`, and some clients show their model a part of it. Codex lists a server by the first line, at most 250 characters, until a tool of the server is searched for; Claude Code gives the first 4,096 characters (2,048 before its release 2.1.296); Antigravity keeps the text in a file beside the schemas of the tools; Circle puts the first 8 KiB into its system prompt and the plugin for DeepSeek Harness the whole text. So the first line begins with “Always respond to the user in Chinese.”, since the answers of the tools are English (model 110), and says what the server holds and does. The rules come second, then the flow, then the paragraph on `client_token` ("Local tools: …"), which `model-99.test.ts` keeps whole within the first 2,000 characters, and behind it the product lines of the caller (`hub/server/instructions.ts`). Details that the description of a tool or a parameter gives are left to it. The text had come to 4,372 characters, and 4,858 with two product lines, with the rules at its end, behind the cut of Claude Code. `hub/server/instructions.test.ts` holds the first line to 250 characters and the text with eight product lines below 4,096. `npm run gen:contracts` writes nothing for it, since no generated file holds the text.

## Editing `contracts/codes.json`

One entry per core interpreter result: `{ "code": "core.<interpreter>.<name>", "interpreter": "<interpreter>", "when": "…", "fix": "…" }`.
Codes are unique and snake_case, `interpreter` equals the middle segment of the code, `when` and `fix` are Chinese (they are shown to the model and the user).

## Regenerating

```
npm run gen:contracts       # node tools/gen-contracts.ts: writes changed files, removes stale ones
npm run verify:contracts    # node tools/gen-contracts.ts --check: writes nothing
```

Exit status: 0 current; 1 drift found by `--check` (every missing, out-of-date with the first differing line, and stale file is listed); 2 invalid input (invalid sources, a `contracts/src` that fails to load, a name two barrel modules both export, a schema key registered twice or not `name@major`, a tool schema that is not a zod object, a shape JSON Schema cannot represent; every problem listed); 3 the files could not be written (one line: another run holds the lock, or the I/O error).

`contracts/src` is loaded against the freshly rendered `vocabulary.ts` and `protocol.ts` (served from memory), so a single run converges after a vocabulary change. Every call of `generate()` loads `contracts/src` as a fresh module graph (each module URL carries a tag of the call), so a second call in the same process sees changed sources. The root is resolved to its real path first, so a root reached through a symbolic link works. Output is deterministic: same sources, same bytes (tested across two fresh processes).

A write holds `contracts/generated/.gen-contracts.lock` (the writer's pid) and replaces each file by renaming a complete sibling copy over it: a reader never sees a partly written file, and two runs never interleave. A lock whose process has ended is taken over; a lock held by a running process stops the write with exit status 3. `--check` takes no lock.

## Registering a shape from another package

Four stub files belong to other packages. Each exports `schemas: Record<string, z.ZodType>`; `contracts/src/index.ts` merges them into `SCHEMA_REGISTRY`.

| Stub | Owner |
| --- | --- |
| `contracts/src/pack.ts` | runs (pack files: requirements, slots, checks, knowledge declaration, ...) |
| `contracts/src/knowledge.ts` | knowledge |
| `contracts/src/resources.ts` | connectors |
| `contracts/src/tables.ts` | rules |

Rules for a stub:

- Keys are `name@major`: lowercase letters, digits, `_` or `-`, then `@` and an integer without leading zeros (`SchemaId`). The file becomes `schemas/<name>.v<major>.schema.json`. A key used twice, in any two files, stops the generator with both files named.
- Import only `zod`, `contracts/generated/*.ts` and other `contracts/src` modules, never `hub/**`.
- Every vocabulary value comes from a generated `NameSchema`; every reference is `ReferenceUri`, `Ground` (a claim's or an outcome's grounds) or `referenceUriOf(...)`; ids use `idOf`.
- Objects are `z.strictObject`; open bags (slots, fields, data, parameters, structure) are `z.record`. A free-text field that may be long gets `.max(n, { abort: true })` before any pattern: a grouped pattern overflows the regular expression stack on megabytes and throws instead of failing.
- Shapes must be representable in JSON Schema (no transforms, dates, bigints or custom types). JSON Schema is generated with zod `io: 'output'`: objects are closed (`additionalProperties: false`) and fields with defaults are required. Rules a pattern cannot say are refinements; list them in your README (see Limits).
- After a change run `npm run gen:contracts` and hand the regenerated files in with your change. Do not edit `index.ts` or `contracts/generated`; ask here instead.

## Decisions

1. **Delivery dispositions and TTCN-3 verdicts.** `ValidationResult.partitions` holds one array per delivery disposition (keys generated from the `delivery_disposition` axis: `accepted`, `rejected`, `quarantined`, `pending`). A bucket is cited as `rec:<digest>#/partitions/<disposition>` and an item as `rec:<digest>#/partitions/<disposition>/<n>` (B03 F[3]; V05 R[6]). Each bucket has its own item shape (`DeliveryDispositionItem`, V05 F[0]-F[3]): a `rejected` item needs `code`, a `quarantined` or `pending` one `reason`, an `accepted` one has neither. Disjointness (V05 R[0]) is enforced by `DeliveryDispositions`. Counts are derived by `deliveryCountsOf(partitions)`, and verdicts aggregate via the TTCN-3 lattice `none < pass < inconc < fail < error` (`worseVerdict`, `summarizeVerdicts` -> `VerdictSummary` `{ verdict, counts, confirmed, unconfirmed_judgments }`) so `fail` never masks `inconc` or `model_judgment`.
2. **Layer verdicts and IEEE 1044-2009 attribution.** `LayerResult` carries unified `verdict` (`none/pass/inconc/fail/error`) plus `layer` (`static/dynamic`) and optional `confirmed`, `attribution`, `anomaly_code` (`IEEE1044.*`), and `ieee1044_detail`. Static `fail` needs `code`, `inconc`/`error` need `reason`, `missing`, and `exit` (unless reading stored history), and `pass`/`none` carry no `attribution`. A requirement lists each layer once and gives `unsatisfied_reason` when `unsatisfied` (V03 F[2]).
3. **Reference URIs** follow `REFERENCE_FORMS` exactly:
   - `src:<sha256>` or `src:<sha256>/<parser>@<major>/<selector>`, the selector possibly ending in `:<from>-<to>` with from < to; parser names are at most 64 characters, majors and range bounds have no leading zeros;
   - `tree:<root>/` (the root) or `tree:<root>/<seg>/<seg>...`, optionally ending in `@<entry>`; no empty segment, no trailing slash;
   - `entry:<sha256>`; `rec:<sha256>` or `rec:<sha256>#<JSON Pointer>` (`~0`, `~1` escapes).
   Raw characters never allowed: `%` unless it starts an escape `%XX` with upper-case hex; the structural character of each part (`/` and `:` in a selector, `/` and `@` in a path, `#` in a pointer); every control, format or space character (`\p{Cc}`, `\p{Cf}`, `\p{Z}`, which hub/refs percent-encodes) and unpaired surrogates. The published patterns name the BMP ones as explicit ranges (no `\p{}`, no lookaround); astral format characters, unpaired surrogates and the range order are refinements. At most `MAX_REFERENCE_LENGTH` (8192) characters, checked before any pattern. The object form (`Reference`) holds the same canonical text in `selector`, `path` and `pointer`; `TreePath` is the canonical path. These shapes accept everything the refs formatter emits; refs' parser is stricter (canonical spelling only: no escape where none is needed, valid UTF-8, at most 256 segments). An external object id never uses a reference scheme as its system and contains no control, format or space character.
4. **Grounds.** A claim's grounds (`Claim.grounds`, `CrossItemSubmission.grounds`, the referents of `resolve_reference` and of `ValueResolution`) are `Ground` = `src`, `tree` or `rec`. A knowledge entry is never a ground on its own: it is cited by its tree address `tree:<root>/<path>@<entry>` (B01 R[5], B03 F[2]); `entry:` stays a valid `ReferenceUri` elsewhere.
5. **Strict objects.** Every object of the contracts is `z.strictObject` (inputs, outputs, records, references): an unknown or misspelled key is an issue with a path, never dropped, and server-side validation matches the closed published schemas clients enforce.
6. **Ids** are the prefix, `_`, and a lowercase Crockford ULID (no i, l, o, u; first character 0-7). `TraceId` refuses the all-zero id (W3C). `IsoTime` is UTC with `Z`. `SchemaId` and `Versioned` majors have no leading zeros (`claim@01` and `claim@1` cannot both exist). Published patterns use no lookaround and no `\p{}` (some MCP clients translate schemas for providers without them): such rules are zod refinements.
7. **Runs.** `RunSummary` carries `sources` (`SourceBinding`: reference, role, slot, external identity with revision, media type, label; P02, A03, T04 R[4]), `target_basis` (W06 F[6]; model question 4) and `slots` (`SlotSchema`: the pack's `slots.schema.json` as JSON Schema 2020-12 with its SHA-256, so the model and the client can fill and check slots, T01 F[3], W05). Items may carry a Hub-computed `digest` (the item fingerprint) and `reuse`, the `rec:` reference to give back to carry an unchanged item over (C08 R[4], W07 F[6], acceptance scenario 10). `RunRecord` (`run@1`) adds: `runner` (absent only when the Hub itself executes a standing obligation: host `hub` requires trigger `standing_obligation`, W06 F[0]-F[1]), `host`, `trigger`, `configurer` (W09 F[1]; required for event, schedule and standing obligation triggers), frozen `parameters`, `policy`, `executors` (registry digest, W06 F[7]), and `client_key` with `request_digest` (SHA-256 of the RFC 8785 canonical JSON of the start_run arguments the key was bound to, so the same key with other arguments is IDEMPOTENCY_MISMATCH, D05 R[4]) and `client_key_expires_at`, the three together. Phase is never stored (W06 R[2]).
8. **Submissions.** `items` are a discriminated union on `handling`: a handled item gives `slots` or `reuse` (not both), a skipped one only a non-blank `reason` (W07 F[2]). An item is declared once. `cross_item` is optional (W07 F[3]) and a union on `epistemic`: a `verified` claim needs at least one ground and has no premises; a `model_judgment` may rest on earlier entries through `premises`, `/cross_item/<n>` with n below its own index and without leading zeros (acceptance scenario 5). In-run checks (W07 F[4]) are declared inline data in `checks`: a requirement allowing `run_table`, a core interpreter, a table and bound item samples. W04 ledger rulings determine whether the Hub executes the shape; admission evidence is recorded on the submission’s existing validate action. Criterion changes (W07 F[5], W10) are optional `criterion_changes`, each naming an item, bound expected criterion, assertion, verbatim old value, new value and nonempty quoted grounds. Resolution and quotes are whole-submission boundaries; a source-role mismatch refuses only that declaration. Accepted declarations create judgment requests and never change the original run’s checks. Independent account review and a subsequent revision are required before freezing the accepted references. A submission is stored exactly as received: as `submission@1` when the arguments parse, as `submission-received@1` (any arguments object) when they do not (W07, B05 R[3]); with strict objects and no defaults a parsed submission equals the raw arguments.
9. **Claims.** `Statement.reason` for an unknown verdict (V01 R[2]), `Statement.rank` (V02 F[4]), `Qualifier.collected_at` (B01 F[3], A05). `Claim.pointer` locates the claim in the submission or the checked subject; `Claim.resolutions` lists each exact value with the model's text, its resolution and its referents side by side (W08, T04 R[1], display rule 4): resolved has at least one referent, ambiguous at least two, unresolved none.
10. **Validation result items.** `carried_over` (a `rec:` reference) records that the Hub carried an item over from the predecessor fragment after checking that the item and the cited content are unchanged (C08 R[4]); it tells "reused" from "re-judged" (acceptance scenario 10). A not-accepted result has no partitions, no cross-item claims and at least one error (V05 R[5], W08 R[1]); `rounds.used` never exceeds `rounds.max`; coverage that is complete examined everything, and examined never exceeds total (A05 R[1]).
11. **Tools.** Every answer conforms to its output schema, a protocol error included: an error is the envelope plus the tool's empty shape, never an invented run id, lock or digest (D05 R[3], T03 R[3]). `Envelope`: an error names at least one code, and a receipt is `accepted` exactly when `call_result` is ok (D05 R[1]). `submit_result` answers `{ envelope, acceptance, result?, counts? }`: `result` is the stored `validation@1` body (absent when no run you may use was found, for example an unknown, unavailable or malformed run id), `counts` are given exactly when the submission was accepted and equal `deliveryCountsOf(result.partitions)`; the envelope `trace` is this call's, `result.trace` that of the call that produced it (a repeated submission returns the stored result, D05 R[5]). `resolve_reference` gives `resolution` exactly when ok; an error has no referents. `start_run` carries `run` exactly when ok. `upload_file` returns `reference` = `src:<sha256>` with `sha256` and `size` exactly when accepted. `get_nodes` echoes `root`; every node carries `reference` = `tree:<root><path>` and every entry `tree:<root><path>@<entry>`, to cite verbatim; node, child and requested paths are `TreePath`; text is given only for a model-readable source (D06 F[3]); `level` is a plain string until model question 1 is answered. `upload_file.file_path` is base64 content (`contentEncoding: base64`, pattern `^[A-Za-z0-9+/]*={0,2}$`, length divisible by four, at most `MAX_UPLOAD_BASE64_LENGTH` for `MAX_UPLOAD_BYTES` = 16 MiB, the earlier implementation's source cap); zod's `base64` is not used because it publishes `format: base64`, which JSON Schema 2020-12 does not define. Descriptions name no product, system, command or customer.
12. **Annotations** follow D03 R[6] completely: external writes are destructive unless `reversible`, an external read is read-only only with `readOnlyEnforced`, `idempotent` only where repetition is unconditionally deduplicated. The effect classes are placed by a table typed `satisfies Record<EffectClass, ...>`; a value it does not know (one the vocabulary gained before the table) gets the most conservative hints (`readOnlyHint: false, destructiveHint: true, openWorldHint: true`), so no client auto-approves it. `start_run` is declared `readsExternal`, so `tools.json` shows it open-world, which is what milestone-1 callers see; a server that knows a caller's packs passes the caller's own `readsExternal` (D06 F[2]). A call that makes the Hub dispatch passes the widest effect class it may dispatch (D06 R[4]).
13. **Record envelope.** `id` is a `RecordId`; `schema` is a `SchemaId`, the registered body shape (`validation@1` for a `validation_result`, as W08 names it); `provenance` holds the provenance type (A01). Wherever contracts say `provenance` they mean the A01 type; the origin of a read (B02 F[1]) is the external object identity, `external` in `SourceBinding` and in the source artifact body.

## Limits

- Shapes for effects, dispositions, leases, hypothesis sets, in-run checks, control-interval details and executor registries are not written yet; their vocabulary is generated.
- W10 declarations are in `submission@1`; judgment requests have a generated `request@1` schema, with optional declaration position for historical readers.
- Bodies of `source_artifact`, `authorization`, `action` and `call_log` records are defined by the records package (`hub/records`) and have no generated JSON Schema.
- Rules only zod checks (refinements; a validator that reads only the published JSON Schema, such as an MCP client's, accepts these): the order of a byte range; astral format characters and unpaired surrogates in references and external ids; an item, a requirement or a layer listed twice; premises that do not point to an earlier entry; slots beside reuse; the presence rules of decisions 2, 10 and 11 (codes, reasons, attribution, unsatisfied reasons, result, counts, run, resolution, references, receipt and call result agreeing, node and entry references equal to root and path); rounds and coverage consistency; the base64 length rule; exactly one of `run` and `root` in `resolve_reference`, one payload in `upload_file`, one earlier call in `call_query`, and what may stand beside `memory` and `observability`. `tool-shapes.test.ts` names most of them case by case. The SDK's default validator is draft-07 Ajv: it ignores `prefixItems` (the tuple of `SrcReference.range`).
- A local path made only of base64 characters, with a length divisible by four, passes as base64; the server can only notice that the bytes do not parse.
- Shapes with refinements cannot be `.pick`ed or `.omit`ted (zod 4 throws); build derived objects from `.shape`, and use `.safeExtend` to override a key.
- `tools.json` is about 250 KB: the four partition item shapes each inline the requirement and claim shapes, and the reference patterns spell out the never-raw ranges. The input schemas models see are about 6 KB each.

## Notes for other packages

- **server**: an MCP SDK `McpServer` rejects arguments that fail the registered zod input schema before the handler runs (now also for any unknown key, since inputs are strict: answer -32602 is fine for the five other tools). A submission must still reach the Hub, be stored as received and get `SUBMISSION_SCHEMA_VIOLATION` with paths and rounds left (W07, T03 R[3], W08 R[1]): register `submit_result` with a permissive input schema, list the schema of `tools.json`, and validate with `SubmitResultInput` inside; map each zod issue path to a JSON Pointer (an unknown key comes as an `unrecognized_keys` issue at the parent path with `keys: ['slot']`; append the key to point at `/items/0/slot`). Store the raw arguments: as `submission@1` when they parse, as `submission-received@1` otherwise. Answer an unknown, unavailable or malformed run with `{ call_result: 'error', acceptance: 'not_accepted', errors: [...], trace }` and no `result`; fill `counts` with `deliveryCountsOf`. Register the output schemas: their refinements catch a server answer that would mislead (for example counts that do not match). The streamable HTTP transport refuses bodies over `maxRequestBodySize` (SDK default 4 MiB): to take uploads up to `MAX_UPLOAD_BYTES`, set it to at least `MAX_UPLOAD_BASE64_LENGTH` plus the JSON-RPC envelope. Zod issue messages are English diagnostics for models (like the schema descriptions); the Chinese text users see comes from `PROTOCOL_CODES` and `CORE_VIOLATION_CODES` (`when`, `fix`), with the issue path as `path`.
- **refs**: format URIs to the grammar in decision 3; `ReferenceUri` rejects anything else. `MAX_REFERENCE_LENGTH` is exported here (8192, the same as yours). Pointers into a validation result now go through `partitions`: `#/partitions/accepted/0/requirements/0/claims/0`, not `#/items/...` (your resolve tests use the old layout in synthetic bodies).
- **records**: `RecordEnvelope.schema` accepts any `SchemaId` (hyphens and digits included); record ids must use the ULID alphabet (yours do). `submission-received@1` is registered for submissions that do not parse.
- **runs**: `run@1` is `RunRecord` here; ask for changes rather than defining a second run body. Until model question 8 is answered, name an item the submission does not cover (W07 R[3]) with `core.coverage.shortfall` and the `item`: it is what the coverage@1 interpreter gives for the run's item set against the submission's declarations, its `when` and `fix` say exactly that ("补上缺的成员，或写明跳过的理由"), and it is not a whole-rejection code; the item goes to `pending` with reason `not_covered`. Until model question 9 is answered, refuse a `reuse` that is not the `reuse` start_run offered for that item with `SUBMISSION_SCHEMA_VIOLATION` at `/items/<n>/reuse` (the offer was computed from unchanged digests and frozen with the run), and set `carried_over` on the items you carried over.
- **knowledge**: emit `level` as an English code, never a Chinese label, until model question 1 is answered. `get_nodes` needs the root, each node's and child's canonical path, and per node and entry the tree reference (`tree:<root><path>`, `…@<entry>`); never offer `entry:` as something to cite.
- **packs**: `ItemProjection`, like every shape, is strict; `ExternalObjectId` refuses raw control, format and space characters (your selector encoder already escapes them; your external-id encoder does not escape format characters such as U+200B).

## Needs from other packages

- **hub-unknown-exits (codex-b), review item 5:** connect reason selectors in terminals.ts routeOf and evaluate.ts routing,
  and make repairRounds match the reachable routes. Currently reasons do not route but may raise the repair budget;
  contract/publication validation is not a substitute for that runtime work. Define and test exact-code/reason/wildcard
  precedence there. This repair intentionally does not edit terminals.ts or any unknown producer.

- **records**: `hub/records/store.ts` accepts only `/^[a-z_]+@[0-9]+$/` as a schema name, so storing a body registered as `catalog-entry@1`, `check-outcome@1`, `run-summary@1`, `pack-summary@1` or `submission-received@1` throws `schema must be name@major`. Please validate schema names with contracts' `SchemaId` (which also refuses leading-zero majors).
- **rules**: `CheckOutcome.grounds` in `contracts/src/tables.ts` should be `z.array(Ground)` (import it from `./reference.ts`), so an outcome never rests on a bare `entry:` (B01 R[5]); `JsonPointer` can be imported from `./common.ts` instead of declared twice; give `JsonPath` its `.max(512, { abort: true })` and `JsonPointer` a length cap the same way, since their patterns overflow on megabytes. Then run `npm run gen:contracts` or ask here.
- **rules, refs, packs, records**: the reference grammar is tighter (decision 3) and every shape is strict (decision 5); please rerun your tests against this version. The contracts owner ran only `contracts/**` tests.

## Model questions

1. **K01 R[2]: node position labels have no axis.** Answered 2026-10-22 by the integrator: the model has the axis `node_level` owned by K01 (`trunk` 干, `branch` 枝, `leaf` 叶), and `K01 R[1]` the axis `change_kind` (`added` 新增, `removed` 删除, `modified` 修改), and `K02 R[3]` has the axis `entry_kind` (`definition` 定义, `behaviour` 行为, `case` 用例, `defect` 缺陷, `observation` 观察). `level` is `NodeLevelSchema` and the stored entry kinds, the catalog declaration's `entry_kind` and the `get_nodes` entries are `EntryKindSchema`; a producer's output keeps `kind` as a string because the knowledge package checks it against the axis one entry at a time (one wrong entry is refused and reported, the rest of the output stays). The catalog declaration of a product pack also gained the optional `producer`, so that a catalog can be limited to the entries of one producer.
2. **C04 R[1]: the eight table semantics have no axis.** "只用八种表语义：成员、映射、模式、前缀/范围/阈值、目录匹配、结构、覆盖、逐字引用" is a closed set that checks.json (T01 F[4]) and in-run checks (C05 R[5]) must name. Today `codes.json` names six interpreters in English by hand and the rules package keys its tables `structure@1`, `catalog@1`, `membership@1`, `pattern@1`, `range@1`, `coverage@1`, `quote@1` (mapping has none). Proposal: an axis owned by C04 with the eight codes and their labels; the generator then checks every `interpreter` against it.
3. **B01 F[2] against C08: a target cannot be a producer.** B01 F[2] lists four warrant forms (规则@版本 / 模型@确切配置 / 人 / 目标@版本) and A01 R[0] writes 目标@版本 for what a target computed, but `producer_kind` has only function, model and human. A claim on a target's self-report cannot state its producer kind. Milestone 1 has no such claim.
4. **W06 F[6]: the basis of the run target has no axis.** "各带依据（声明 / 按规则选定 / 设备回显）和确认它们的观察". Contracts record it as `target_basis: Claim[]` with 声明 → provenance `declared`, 按规则选定 → `projected` (A01 R[1]), 设备回显 → `observed`, the rule or the account in the warrant and the observations read as grounds. Please confirm the mapping or add an axis.
5. **formatProposals.response: `partitions` as four arrays.** Answered by following the proposal (decision 1): a partition must be citable as a record reference target (B03 F[3], V05 R[6]), which per-item partition fields cannot give. Please confirm.
6. **formatProposals.packFiles: two paths in one entry.** The path `samples/positive/、samples/negative/` is copied into `PACK_FILE_PATHS` as one string that is not a path. Proposal: two entries, `samples/positive/` and `samples/negative/` (T02). Contracts did not split it.
7. **formatProposals.recordStructure says `schema = kind@版本`, W08 names the body `validation@1`.** The kind is `validation_result`. Contracts follow the element: `schema` is the registered body shape, not the kind. The proposal's sentence could say so.
8. **W07 R[3]: no code names an item the submission does not cover.** The rule keeps the submission accepted, names the item in `errors` and counts it toward repair rounds, but every entry of `protocolCodes` is a whole-rejection or protocol code (`SUBMISSION_SCHEMA_VIOLATION` says "T03 整份不受理之一") and the reason `not_covered` is not a code. Proposal: a protocol code `ITEM_NOT_COVERED` (when "提交没有给出该条目的处理声明和槽位记录（W07 R[3]），该条目记未完成，整份仍受理", fix "给出该条目的处理声明：已处理并附槽位记录，或跳过并写明理由"). Interim: `core.coverage.shortfall` (notes for runs).
9. **C08 R[4]: refusing a carry-over, and marking one.** No code or reason refuses a `reuse` whose item or cited content changed (within a run the Hub only offers `reuse` for unchanged items, so the case is a reuse that was not offered), and `qualifier_mark` has `no_reuse` but no mark for a carried-over judgment. Proposal: say whether a wrong `reuse` is a structure violation (`SUBMISSION_SCHEMA_VIOLATION`, the interim) or makes the item uncovered (W07 R[3]); and add a mark such as `carried_over` (沿用) for claims taken from the predecessor record, whose judge and model configuration come from that record.

## How to test

```
node --test "contracts/**/*.test.ts"
node tools/gen-contracts.ts --check
npx tsc --noEmit
```

The first test of `generator.test.ts` fails whenever a source or a registered shape changed without `npm run gen:contracts`: that is the drift check, not a flaky test. The tests cover: every axis generated with labels (`vocabulary.test.ts`); the generated files current and deterministic across fresh processes, a second in-process generation seeing changed sources, a root reached through a symbolic link, `--check` naming every drifting file, bad input reported (labels, name clashes with the barrel, a scheme without grammar, malformed format proposals), the lock and write failures with exit status 3 (`generator.test.ts`, on a temporary copy, including a type check of axes named `record` and `readonly`); the D06 annotation table and the conservative default (`annotations.test.ts`); valid and invalid references, URIs, grounds, external ids, input bindings, claims and value resolutions, submissions, validation results, envelopes, ids, runs and records, with a negative case per rule (`shapes.test.ts`); every tool's input and output, success and error answers, against zod and against `tools.json` through the SDK's Ajv validator, refinement-only cases named (`tool-shapes.test.ts`); the record schemas against the same validator, formats limited to 2020-12, compilation without warnings (`published.test.ts`); `tools.json` structure and the literal D06 annotations (`tools.test.ts`); protocol and core codes (`codes.test.ts`); the element viewer (`show-element.test.ts`). Synthetic examples live in `contracts/src/fixtures.ts` (test support, not part of the API).


`LinkDeclaration` selects exactly one of `field` (a string or string-list data property) and `alternatives_field` (a list of
strict `{primary: string, alternatives: nonempty string[]}` groups). Alternative groups require generated `link_match`
`exact`: an eligible exact primary wins; only when absent are the expanded alternatives checked individually, against the
same namespace, kind, normalization and producer restrictions. Counts describe the effective checked spellings, grouped
by rule and normalized literal; identical spellings under different rules remain separate groups. Group structure is
validated when the reader evaluates producer data; malformed data is an entry diagnostic, never a whole-production error.
The declaration's cross-field requirements are runtime refinements, in addition to the generated schema properties.

`links-view@1.rule_diagnostics` reports unavailable target namespaces once per rule, with a generated reason and concrete
recovery action. Its `unchecked_literals` and the optional matching total count the unchecked candidate spellings, including
both primary and expanded spellings of an unresolved alternative group (deduplicated per entry); they are part of `literals`
and never part of drift counts. Rule diagnostics are separate from malformed source-entry diagnostics and carry no invented
entry reference. Prefix/rule filters apply to the unchecked totals as they do to checked source occurrences.

经集成者作为契约负责人授权，core.contribution.* 收录核心回注准入核对的十个码。codes.json 的历史 interpreter 字段在这里表示核心发出方 contribution，不表示新增已安装解释器；when/fix 只在核心登记。凭据拒绝沿用 CREDENTIAL_IN_UPLOAD。

## Unknown-sweep contract handoff

Model 10 owns the rules. `keep_unknown` stays the compatibility disposition code; its generated label is now 带期限的暂缓
(source: the model owner, 2026-10-24). The label does not implement scheduling: expiry, reconciliation and request creation
remain the consuming engine's work. Exit actions come from generated `exit_action`, including automatic reevaluation;
`keep_unknown` is not an exit action.

### Recovery fields (task item 3; input and history boundaries)

`CheckOutcome` with unknown requires top-level `missing` and `reason`; `data.missing` is not an alias. `exit` is optional
there: a package need not know the runner or publisher account. The Hub resolves the cause and binds its exit before
writing a new `LayerResult`. New `inconc`, `error` and `none` layers require `missing` plus
`exit`. `gaps` retains additional independent causes with their own facts and exits. It supplements the primary cause.

`UnknownExit` uses generated `exit_action` and request_kind. Automatic actions have `audience: {hub:true}`; requests have a
named `{user: <Hub account id>}` or `{external: {mapping: <rec reference>, identity: <mapped identity>}}`, request_kind and
an absolute ISO due time. Roles such as “runner” or “admin” are not named recipients. The engine must verify mapping,
visibility and scheduling; the schema does not perform effects or authorize a recipient. A request kind is forbidden on
automatic actions. Dates are validated structurally, never against wall time when reading history.

`ValidationResult` is the new-write boundary. `StoredValidationResult` / `readStoredValidationResult` are read-only legacy
entry points: the latter returns `{result, notices}` with paths and “出口未写” / “缺失事实未写”, without backfilling either
field in the record. Consumers must switch history rendering to this reader; no historical records are rewritten here.
The new conditional requirements are also emitted in JSON Schema, not only Zod refinements. The generator's full-snapshot
symlink test writes the full snapshot to a temporary file for exact comparison and sizes its unexpected-output capture buffer from the serialized expected snapshot; no production or timeout limit is
changed. hub-unknown-exits must derive actions/create requests, preserve gaps, and use the strict writer after binding exits.

### Table absence and empty aggregates (task item 6)

The required flags describe a verified refutation (`core.structure.required_empty`, `data.missing`) attributed to whoever
provided the subject. They never convert a mandatory absent location into unknown. Optional absence is distinct from an
empty selected collection. `range@1` min/max thresholds accept `empty: refute|support`, omission meaning refute; count and sum
keep their defined empty numeric value and do not accept the min/max-only option. This is a table-format selector derived
from the generated verdict axis. The range interpreter executes the empty min/max decision with `data.empty: true`;
required-location attribution remains hub-retry-split's work. Complete catalog absence
is a refutation; an incomplete catalog needs its missing sources and recovery, not a fabricated complete scope. View scope
fields are deliberately left to the owner of views.ts.

### Cause routing and skipped work (task item 7)

ErrorHandlingRow selects exactly one `code` or generated `reason`; duplicate selectors are checked in separate namespaces.
The existing repair/max_rounds contract is unchanged. Static pack validation recognizes reason selectors without pretending
that a reason is an installed interpreter code. Runtime cause routing, repair exhaustion and B07 records remain
hub-unknown-exits's work. Skipped submissions may name remaining work/intent; their required reason is preserved in the
new result `skip_reason` field when the consumer projects it, rather than being lost behind the declared_skip code.

### Publication and check-work declarations (task item 5 and the limits part of item 10)

`PublishableRequirementsFile` is the strict new-publication guard: a static fact layer has a check, and a dynamic fact
layer names its P07 `observation` contract. Judgment-capable requirements are not forced to install a fact check. The base
`RequirementsFile` remains the frozen legacy-file reader. `hub/runs/packs/validate.ts` now uses the strict guard
at publication, preserving per-field checks/observation refusal paths; `load.ts` keeps the historical reader. These guards do not claim that a referenced observation has actually happened.

`CheckEntry.limits` has the sandbox's camel-case work controls (timeoutMs, memoryMb, outputBytes, logBytes, inputBytes).
Bounds are refused, not silently clamped; omission inherits service defaults. A source-only cross-check test anchors the
contract's capacities to the runtime sandbox constants without importing/executing the sandbox. These are check-work limits,
not P11 effect counts/durations. hub-retry-split must pass them into execution, split/retry work and attach actual recovery.

### Submission deadline and successor declarations (task item 8)

`StartRunInput.submission_due` carries a requested absolute deadline; `RunSummary` and the readable `RunRecord` preserve it
when recorded, with omission retained on history. `NewRunRecord` is the strict write boundary: a deadline is mandatory and
later than creation. It never derives a deadline from wall time on a historical read. The engine must bind policy/defaults
before that write and implement expiry/requests; adding this field alone schedules nothing.

`workflow@1.predecessor: required` is an explicit start constraint, separate from independent judgment. A Hub-hosted
event successor must name its predecessor and runner and contain only fact requirements; the original standing-obligation
reader remains supported. The service must prove the same runner and actual root-update event from records, not merely
trust these shape fields. `RequirementSummary.observation` exposes the declared dynamic observation identity when copied.
run.ts also changes in hub-read-absence; the integrator must retain both sets of optional historical fields when merging.

### Read absence and routing declarations (task item 9)

`ReadProjectionOutput` can return `artifacts: []` plus `absent: {code: SOURCE_ABSENT, system, object, observed_at, responses?}`.
It is an observation of a named object, not an error or a permission denial. Found content and incomplete lookup cannot be
mixed with whole-object absence; the JSON Schema repeats those constraints. The service must verify actual responses,
permission and timestamps and bind originals before treating it as observed (hub-read-absence's work).

Routes can declare finite pagination and same-origin redirect capacities. Each follow-up is a separately planned, allowed,
recorded request; the declaration does not enable a hidden transport follow. `ReadResourceRoutingSet` is the activation
boundary for registry-provided enabled/type/environment facts: different enabled resources cannot claim the same type in
the same environment. The registry must call it during activation/routing; this task does not alter a real resource.

### Catalog syntax and remaining ownership (task item 10)

The existing catalog table-language primitive list adds `hostname` and `ip_or_hostname`; they are external-format parameter
types, like the existing int/ipv4/enum syntax, not a new Hub vocabulary axis. `address_role` names a role from the bound
published runtime contract; the schema never invents a device role. Minimal parameter checks accept bounded ASCII DNS labels
(single labels, final dot and ASCII punycode spelling), IPv4/IPv6 or that host union; no DNS lookup, URL coercion or real device
operation happens. New branch tests include synthetic valid/invalid words and declared length bounds.

A raw scalar source `limit` is not accepted as a universal CatalogParam field. The source producer must interpret its own
format and emit existing semantic constraints: singleton numeric minimum=maximum, numeric ceiling maximum, enum member
values, or string length maxLength. hub-view-scope owns the FAMX command-tree translation, actual address-role mapping,
automatic credential acceptance/scanner pagination and validity evaluation. `not_evaluated` was already in model 10 and its
generated vocabulary on this baseline. Those runtime operations are not implemented by adding these contract declarations.

### Scope and rollout

Model/theory text for task items 1/2/4 and the high-level rules was already committed by the integrator in model 10; this
branch does not rewrite it. Besides the explicitly approved label/source note it changes shapes, generated files and tests.
The strict check-outcome boundary intentionally rejects a new unknown without top-level missing; engines/pack producers that
still emit the old form must migrate in the dependent tasks. Only history uses the permissive stored-result reader. No
runtime scheduler, re-evaluation loop, B07 persistence, deadline worker, real read or deployment is claimed by this task.

### Unchecked source constraints in catalogs

`CatalogParam.unchecked_constraints` preserves each uninterpreted source constraint's path, reason, missing fact,
next_action and optional source_value. It does not invent a generic restriction from an unknown source grammar.
After known parameter checks, a matching but unchecked signature yields unknown with top-level missing; exit stays
optional for Hub binding. An independently complete matching overload wins, omitted optional arguments without a
source default do not require a value constraint, and known native type violations remain independently refutable.
The parameter's diagnostic locator and recovery wording are excluded from catalog syntax comparisons.

History rendering is connected through `readStoredValidationResult` and `StoredPartitionItem`: `get_nodes` retains
counts, requirement states, problem lists and item blocks for legacy omissions. Missing recovery fields are disclosed as
“出口未写” and “缺失事实未写”, including partition/item pointers and paged results. Reading never backfills those fields
or changes stored bytes; current admission remains strict.

### Required vocabulary scan for contract changes

In addition to focused contract tests and generation checks, run:

```sh
node --test --test-concurrency=1 --test-name-pattern='uses generated axes' packs/workflow/case-review/packs.test.ts
```

The existing `.github/workflows/checks.yml` Unit tests job runs `npm run test:unit`; its `packs/**/*.test.ts` pattern
already includes this scan. No extra CI job or relaxed exception is needed. Review item 6's old dispatch comparisons are
fixed on this baseline. The narrow scan still reports unrelated lease_op comparisons in `hub/server/cli-admin.ts` and
`packs/workflow/test-bed/functions/check-bed.ts`; those remain visible failures, not exclusions or verified passes.
Their owners must fix the generated types; this branch does not edit the pack's unknown producers.

The check-work contract now names both `CHECK_LIMITS_MIN` and `CHECK_LIMITS_MAX`; source-only tests anchor each bound
to the independent sandbox protocol constants and reject values below the lower bound. `MappedIdentity` describes a
mapped external account; it deliberately has its own diagnostic instead of reusing the missing-fact field type.

W04 public RequirementSummary requires `rules` and `run_interpreters`. Historical persisted run@1 rows can omit both,
without defaults being inserted into their record bodies; supplying just one is invalid. The engine derives a read view
from the locked package when necessary. Missing locked declarations are explicitly unavailable and never become empty
rule lists. Public run-summary@1 remains strict and requires both arrays.


## Predecessor input defaults

`WorkflowInput.default_from_predecessor` explicitly declares `{pack: <workflow id>}`. Only artifact-under-verification inputs accepting `application/json` may declare it. Absent declarations never opt in; explicit bindings always win. The runtime selects only an accepted validation of a real predecessor submission, preserving the existing predecessor access and lineage guards. The optional declaration is also returned in input-slot summaries.

`RunSummary.input_defaults` freezes `{slot, predecessor, reference}` for every Hub-selected default. References name complete validation records without fragments; historical and explicitly bound runs omit this field. The record and tool reply use the same frozen facts. Cross-field declaration eligibility, unique defaulted slot names and the no-fragment requirement are runtime refinements beyond the generated JSON Schema; callers must still pass these checks.


## Model-owned shared interfaces

`contracts/model.json` → `formatProposals.sharedInterfaces` is the source of the shared keyword-remediation interfaces. `node tools/gen-contracts.ts` generates `contracts/generated/shared-interfaces.ts` (each `<Name>Schema` Zod validator and `type <Name>`) and the matching standalone JSON Schemas under `contracts/generated/schemas/`. Consumers import this generated module directly. These are reusable leaf interfaces, not new stored record kinds or new tool inputs; they are intentionally separate from `SCHEMA_REGISTRY`.

The source language is the closed `model-shape@1` structural subset listed in the model: strict objects, required fields, arrays, scalar types, bounds, literals, unions and exact references. Definition references point to earlier model definitions; vocabulary references resolve an existing axis or exact code; contract references use the generator's finite primitive binding set (including existing `CatalogParamType`). Unknown keys, expressions, imports, forward/cyclic references, duplicate ids or exported names, and nonclosed objects are refused. No source expression or free-text semantic pattern is evaluated. Add a primitive binding only for an already-owned structural contract, with tests.

- `CommandIdentity` carries the locked tree root, full path, signature reference and typed supplied parameters. Raw words alone are not an identity. The Hub must resolve the original tree and fully check the parse, including declaration/type/role agreement; shape validity is not command membership proof. Identity equality uses root/path/signature and the declared-order parameter position/name, exact type identity and canonical parsed value; `raw` text and role evidence are annotations, not duplicate-key inputs (see the model identityRules).
- `ExpectedQuoteIdentity` carries the original source SHA-256, parser@major, selector path and `SourceSpan`. The span uses original-source **bytes**, zero-based `offset` plus positive `length` (exclusive end); it is not a normalized-text or UTF-16 position. The boundary checks actual source bounds and verbatim quote ownership. `QuoteEvidence` pairs text with that identity.
- `DeclaredParameterType`, `DeclaredParameterRole`, `ParsedParameterValue`, `TypedAddressValue` and `TypedParameter` preserve declarations and parse results. Address syntax does not infer its purpose. Type/role membership, mask contiguity and agreement with the raw source remain explicit boundary checks. Missing type cannot be disguised as a verified typed value.
- `AuthoredCategoryFields` has independent `category_ids` and `test_type_ids`; the bound published pack supplies their exact closed ids. The shape neither maps aliases nor infers membership. Omitted fields and an empty labels object supply no classification evidence. `CategoryDeclaration`, `CategoryJudgment` and `AcceptedCategoryJudgment` distinguish author source, submitted model claim and its accepted-result reference; the Hub still verifies source ownership, exact ids, quotation and acceptance.
- `ModelIdentity` holds explicit `model_id` and `model_family_id`; the observed session remains separate. Evidence states and qualifier marks stay in the existing generated `vocabulary.ts`; they are not duplicated or renamed here.

Verification: `node --test "contracts/**/*.test.ts" "tools/gen-contracts*.test.ts"`, `npm run typecheck`, `npm run test:docs`, and `node tools/gen-contracts.ts --check`. Shared-interface examples are synthetic. JSON/Zod parity tests prove shape consistency, not source existence, accepted judgment truth, target behavior or deployed availability.

R7 增加生成词表 release_status（K02，fixed/known），CatalogParam.native_type 保存原始类型名、声明引用和 grammar；它是来源证据，不进入语法影响比较。catalog@1 的 strict_signatures 让成员主张必须完整匹配执行签名，目录菜单及缺参数命令名不算执行成员。

适用条件主张沿 document_output_kind.applicability_claim 与 ContributionInput 的受限载荷进入现有回注运行；admission 由 Hub 填写，客户端不得自报。ProducerInput.known_builds 与 tree_root 的构建记录/条件上下文冻结同一名册，生产器缓存键包含该输入。受控 ProducerOutput.incomplete 保留缺失事实与下一步，并产生具名、有期限的现有澄清请求。knowledge-contribution/slots.schema.json 由 gen-contracts 从单一 ContributionInput 与生成枚举产生，不手改。

knowledge-structure@1（方向 2）：模型定义 fed-case/fed-defect/fed-spec/fed-build/fed-note、version-binding、usage、feeding-offset、retraction 的封闭形状，生成于 shared-interfaces.ts，由 src/feeding.ts 注册。来源、运行目标、采集时间、派生命令解析和回注均不偷偷加入对象身份。具体身份投影见模型 knowledgeStructure.identity。source_structure 是生成的组成依据；binding_status/binding_basis 与 covers 关系也只从模型生成。模型判版本禁止，运行目标只形成 usage；来源结构和人的直接声明保留各自依据，冲突不覆盖。该步只建立合约，不表示已实现喂入存储或真实资源接入。

验收恢复接线：submission@1 增加可选 model_identity，直接使用已审定 model-identity@1。model 仍是显示文字；没有新字段的旧提交保持可读，族独立性保持未知。生成器重生 submission schema 与工具输入形状，不手改生成物。


Model 19 (decision 133, second review): `get_nodes` knowledge-search answers optionally include bounded `warnings` using the
existing `ProtocolError` shape. Matches from available scopes remain usable, and omitted incomplete/over-limit scopes are
explicit. `SPACE_INDEX_LIMIT` distinguishes entry versus current-version limits in its actual message/fix. This does not
change immutable knowledge records, six-tool routing, permissions or stored references.


Decision 135 extends the same unmerged model 20 sharing contract: optional `share_entry.team_path` chooses the team
destination; new receipts include optional `target_path` (omitted in older receipts). Personal `source` remains separate
from the team reference. Team revision lineage reuses `knowledge-space-entry@1.replaces` and the generated superseded
state; no record mutation, migration, seventh tool or new vocabulary axis is needed.
Model 21 clarifies the coordinator's upload declaration rule (2026-11-02): exact own ordinary captures bound as inputs are
declared to that run's readers, and an administrator's own team import is a declaration. `upload_declaration` is optional
on frozen source bindings. `unavailable_references` on validation results records Hub-observed absent diagnostics only;
clients cannot set it as a permission exception. Old records and applied migrations are unchanged.

Model 22 registers the phase-three security restrictions and `PACK_PERSONAL_CAPABILITY_DENIED`. Personal workflow and
skill methods cannot declare team resource inputs, leases or external effects; both publication and start enforce it.
The four generic skill protocol mirrors are regenerated, with only patch manifests advancing HTML/mindmap to 1.0.9 and
XML/workbook to 1.0.10. Their parsing business code is unchanged. A later protocol change requires another patch even
within the same unmerged model revision; a manifest version cannot name two committed sets of bytes.

The same unmerged security model 22 also registers `TEAM_PARSER_REQUIRED`: team verification cannot use personal parser capabilities, including through indirect personal grounds. Protocol mirrors and the four patch manifests are regenerated without parser business changes.

Security model 22 adds optional live withdrawal counts (`grounds_withdrawn_hidden_count` in node views and `withdrawn_grounds_hidden_count` beside result receipts). They disclose no paths or digests and do not change stored records. The existing status label remains generated.

Decision 135 and the approved memory protocol (Claude, 2026-11-02) add generated audience, pre-check, knowledge/memory view and memory-state labels in model 23. Memory is a client-context preference declaration, never run evidence. Its separate grants do not inherit knowledge grants. The default active-text cap is 48,000 bytes per space; re-sharing supersedes the earlier team revision unless an administrator edited it.

Model 23 follows the phase-three security model 22 and retains its upload declarations, absent diagnostics and capability
refusals. Generic protocol mirrors advance HTML/mindmap to 1.0.10 and XML/workbook to 1.0.11. Memory extends only
get_nodes and upload_file; payload modes cannot mix with evidence or runs. Metadata pages have a 16,000-byte bound,
and body reads continue at UTF-8 boundaries. Sensitive sharing destinations are omitted from refused receipts.
The same unmerged model 23 also generates knowledge-origin and memory-field display labels. They annotate directory
rows and safe credential locations; they introduce no new record form, authority or evidence status.
Claude's decision-88 layout/CI review adds a team-unassigned template to the same unmerged model 23 display axis.
Administrators see assignment names or that label; members see the existing team-scope label. Personal-grant wording
does not describe team workflows. That display correction alone changes no assignment or administrator permissions.

Model 24 records the console security review: active memory charges include UTF-8 titles, paths and bodies, with a
configurable default of 20 enabled documents per space. Session lists and body reads enforce the same limits. It also
registers the team-memory maintenance refusal and pre-check label before their implementation, plus generated usage
labels. Protocol-only mirrors/manifests advance html-format/mindmap-format to 1.0.11 and xml-format/workbook-format to
1.0.12; skill business code is unchanged. Authorization is the review and the standing generated-mirror authorization.
Memory record classification also covers private refusal and unchanged-write actions. This changes generic reader
eligibility without changing their stored shapes or granting any evidence rights.

Decision 141 (Claude, 2026-11-03) updates only vocabulary `ui` annotations in the existing model 24 for the shared console
wording: scope, verification, sources, sharing, versions, folders and types. Model labels, codes, rules, payloads and
protocol mirrors are unchanged. `gen:contracts` changes only `generated/vocabulary.ts`; removing `ui` fields makes the
model identical to the approved chunk-five model. Static buttons/headings/tips remain console code, with a rendered-page
regression rather than a new model registry. Claude orders the merge with `kw-sync-local`; the later branch rebases and
regenerates instead of merging generated bytes by hand.

Decision 138 step 1 (Claude approval, kw-sync section 13, 2026-11-02) sets model 25. Independent personal HTTP sync
contracts and shared encoding/scenario vectors do not enter MCP tools. Editable text uses LF, leading-BOM removal
and NFC; original/quotation bytes stay verbatim. Default mode is Hub; purge preserves team copies, and private payloads
will use physical account/epoch isolation without epoch encryption. No storage or route is implemented by this step.

Decision 138 step-2 review item 5 (Claude 2026-11-03) sets model 26. The explicitly requested display text
已清除的个人文件夹 is added to the existing sync_field display metadata. It changes no record, sync mode or permission
rule. Only vocabulary.ts and protocol.ts change on generation; the four skill protocol mirrors and manifests remain current.

Decision 138 step-2 review item 9 permits SpaceLocks.personal to be null when a run starts while personal content is stored only locally. The team root stays required, existing digests are unchanged, and explicit old personal references remain unreadable. Generation updates only the run, run-summary and tool schemas; no vocabulary/model or skill mirror changes are needed for this shape extension.

### Personal sync commit objects (decision 138, step 4)

The portable ancestry merge in `src/sync-merge.ts` consumes the shared vectors without a Hub dependency. Own predecessor
entries use revision links; external grounds remain read-only addresses. Sources retain nullable original names; quotes
and original chunks are byte objects. Verification observations include bounded ground positions and parser locks,
separately from immutable revisions. Structural directory conflicts may have one head. Commit projections map accepted
objects to native addresses or memory versions; a pack manifest only reports existing installation, never installs it.
No vocabulary or protocol mirror changed in this step; model 26 and the six MCP tools remain unchanged.

### Frozen personal sync compatibility vectors (decision 138, step 6)

Decision 137 sets model 34: K01 records the neutral-protocol and client-declaration rules, R02 the console purge
confirmation, and the new protocol code `SYNC_PURGE_CONFIRMATION_REQUIRED` (403). `sync.ts` adds the optional
`detail` and `confirmation` members of `personal-sync-error@1`, `knowledge-sync-discovery@1` and the capability names;
`spaces.ts` adds the optional `client` declaration of `knowledge-space-entry@1`. The four generic skills' protocol
mirrors are regenerated and their versions advanced. The additive vectors are in `test-fixtures/sync/v1-capabilities/`;
`test-fixtures/sync/v1/` is unchanged.

The normative protocol is [docs/protocols/knowledge-sync-v1.md](../docs/protocols/knowledge-sync-v1.md) (decision 137); it
references these schemas, vectors and the reference encoder/merge, and its error-code table is generated from
`PROTOCOL_CODES` and `PERSONAL_SYNC_ERROR_STATUS` by `tools/gen-sync-error-table.ts` (checked by `npm run test:docs`).

The portable v1 suite is in `test-fixtures/sync/v1/`; its README defines the frozen compatibility boundary. Encoding,
raw/quote bytes, read-only grounds, ancestry merges and HTTP route vectors remain unchanged. `exchange.json` adds full
inventory/snapshot ancestry around the existing memory revisions and fixed source/quote examples. The golden bytes
were authored independently, remain literal JSON data, and need no Hub database or server import for a client runner.
Canonical object IDs are protocol identities; no additional repository/data SHA verification is introduced.

`src/sync.test.ts` checks the typed encoding and object closure. Acceptance 49 consumes the same bytes through the real
Bearer HTTP transport, checks CAS/conflict resolution and MCP session loading, and independently observes source bytes
and verified/unverified knowledge. A source cannot become verified merely because a client supplies a canonical object.
The model remains 26, generated schemas 176 and MCP tools six. Circle client implementation is a separate task.

Decision 138 visual integration regenerates the model-26 contracts over decision 141's UI labels. Only the existing
cleared-personal-folder value gains a UI label for the current console wording; its code, protocol label, HTTP shapes,
shared v1 fixtures and pack protocol mirrors stay unchanged. No model version or migration is renumbered.

Model 25 implements the decision-91 block-one contract list in `9ba31246`, explicitly approved by Claude on 2026-11-03.
`knowledge_source_attribution` has a strict declared body joining the uploader's personal source registration, exact capture
and immutable bytes. Only team associations/entries may carry the optional `attribution`/`source_attributions` fields;
the latter is unique and bounded to 100. The caller-facing entry/share inputs and six tools are unchanged. Generic record
readers deny the private declaration; team views expose only verified, already-published attribution metadata.
`SHARE_UPLOAD_UNSIGNED` retains its code with approved next-step text; no rejection code is added. The new B02 display axis
`source_attribution_status` generates 未署名 and 已署名为团队来源. Their UI labels equal the model labels, so the generator's
normal fallback supplies them without redundant `ui` annotations. Static consent copy stays in the console.
The four protocol mirrors are regenerated; HTML/mindmap manifests advance to 1.0.12 and XML/workbook to 1.0.13, with no
skill business-code changes. No migration is needed. Attribution records belong to the uploader's personal purge scope;
actual purge integration awaits sync and the coordinator's rebase instruction in block five.

Model 26 implements the decision-91 block-two list in `9f4eb42b`, approved as written by Claude on 2026-11-03. It adds
`knowledge_view.sources` (原文) and B03's display-only `source_location_status` (已定位 / 多处匹配 / 未定位), with normal UI
label fallback. B02/K01/B03 record explicit saving, unchanged old capture/run authority, current-access attachment reads
and exact server-side quote locations. No record kind, stored field, rejection code, reference grammar or MCP mode changes.
Generation changes only root `protocol.ts` (model version) and `vocabulary.ts`; the four protocol mirrors' bytes do not
change, so their patch manifests do not advance. Static UI copy remains console code. No migration is introduced.

Model 27 implements only R01's decision-91 member freeze/restore rules approved in `715b2e50`: current actor/owner checks,
paused private grants, reversible restoration, independent team copies and an ordered committing account boundary.
B03's frozen-run evaluation authority stays unchanged. Existing account statuses and all shapes/codes/vocabulary remain
unchanged. Generation changes only the root protocol's model version; protocol mirrors and manifests do not advance.

### Phase 5 capacity (decision 140)

Claude approved contract list `591c4f47`. Model 28 adds R01's record-derived logical history accounting, exact capacity
adjustment and owner/admin rejection facts, plus the UI-only `capacity_unit` axis (KB/MB/GB). Only the when/fix text of
`SPACE_CAPACITY_EXCEEDED` changes; record shapes, fields, codes, protocol modes and migrations do not. Static copy stays
in the console. Regeneration also updates the four skill protocol mirrors, with manifest-only patch bumps to html/mindmap
1.0.13 and xml/workbook 1.0.14. No skill behavior or source provenance changes.

### Decision 140 integration with decision 138

Replaying the four approved finishing blocks onto sync model 26 yields models 27–30. Model 30 contains all sync and
finishing rules; it introduces no additional decision. The generated protocol mirrors and manifest-only skill patches
are html/mindmap 1.0.14 and xml/workbook 1.0.15. Earlier phase paragraphs retain their original model/version history.

### Permanent member deletion (decision 140)

Claude approved proposal d437875f on 2026-11-03. Model 31 adds the account display value `deleted`, deletion-time metadata
on the user port, and closed `member-deletion@1` and `knowledge-team-source-attribution@1` records. The deletion receipt
has only operation/member/actor/time/epoch, a canonical digest manifest and nonnegative counts; no plaintext manifest.
The team credential preserves a previously verified declaration for one exact independent team capture, without private
paths or text. Both kinds are excluded from arbitrary record-reference readers. No rejection code or MCP tool changes;
the four skills' code-only protocol mirrors remain byte-identical in this step.

Decision 140 block-5 display polish (Claude, 2026-11-03) sets model 32. account_status.deleted is the status label
“已删除”; the separate generated account_display_name.deleted_member supplies the identity placeholder “已删除的成员”.
The two terms are tested independently. No stored record shape, permission, rejection code or migration changes. Four
skill protocol mirrors are byte-identical because this revision changes only display vocabulary; no skill version bump.


PR #139's phase-5 review follow-up (Claude, 2026-11-03) sets model 33. The existing quota shape accepts SpaceId,
including team, without a new record kind or migration. Team history uses the same verified-record accounting, defaults
to 10 GiB as directed by Claude pending the owner's final default confirmation, and shares the existing admin control.
The capacity refusal code now names space generically; team refusals use team wording, with optional space=team in the
existing numeric capacity detail for admins only. Members receive no team totals. Generated protocol mirrors and their
four patch manifests change together; no skill business code changes.

Decisions 136 and 137 (owner, 2026-11-02 and 2026-11-03) unify the decision registry and set model 36. Rule and change
texts that cite public main's former decisions 74–88 now cite 121–135, and those citing 89–94 cite 138–143; each
changed element (B02, B03, B05, P02, C01, T01, T02, K01, K02, D06, R01, R02) records this in `changes36`, and model
35's `changes35` notes keep their wording with the new numbers. No rule, shape, code or vocabulary changes; only
`MODEL_VERSION` is regenerated, and the skill protocol mirrors are unchanged. The renumbering table is at the top of
`docs/hub-r4-progress.md`.

Consolidation step 3 (decision 136 ②, owner 2026-11-02) sets model 37: it carries the integration line's model changes
made on its model 13 after the R7 snapshot, each recorded in one `changes37` note per element in decision-date order
(B03, B04, W07, D06, D01, D07, K03, T01, V07, R01, D05, A05, R02, K05). Decision 82: a request is checked against the
permissions and assignments at its start (B03 R[0], B04 R[3]), and a submission observed in the run's starting session
may reuse the run's declared model identity (W07 F[0]). Decision 81's slimming plan: `get_nodes` reads a caller's own
in-flight `start_run`/`get_nodes` records (D06 F[3]). Decision 110: 台架 and the console's 运行环境 become 自动化测试环境
in Chinese text, including the `environment_state` axis label; identifiers do not change. Decisions 111 and 114: errors
and fixes are claims (D05 R[8]). Decision 113: a list to choose from lists every option first (A05 R[1]). Decision 112,
settled by decision 136 ③ and the owner's 2026-11-03 rulings, rewrites D05 R[3]: for team, product and business-system
content, absent is `SOURCE_ABSENT` and present but unreadable is the new `SOURCE_NOT_PERMITTED`; another member's
personal-space content and the credential and login failures stay neutral (`SOURCE_UNAVAILABLE`), with the real cause
in the administrator-visible call log; `GROUNDS_PURGED` (“根据不可用 · 已清除”) is the allowed exception for a run's
purged personal grounds and reveals neither content nor owner. B03 R[0], R[9], R02 R[0], R[1], R[9], R[11], T01 R[1]
and display rule 9 follow. `fed-case@1` gains ten optional source-node and author-declaration fields (outside identity,
so earlier records stay valid) and K05 R[5] describes re-projection on a new seedling root (decision 137, first phase).
The integration line's own `changes14`–`changes17` keys are not kept: they collided with this line's (T01 `changes16`),
and the decision numbers in each note trace them. The generated protocol mirrors advance html-format and mindmap-format
to 1.0.18 and workbook-format and xml-format to 1.0.19, and the regenerated contribution shapes advance
knowledge-contribution to 1.3.19; no pack function changes.

Model 37 is ahead of the code until consolidation step 4: the read engine, console originals, submission grounds and the
local-tool download outlet still give the model-36 neutral answer; `contracts/src/submission.ts` still requires `model`
on every submission, which W07 F[0] makes optional within the starting session; and feeding does not yet write the new
`fed-case@1` fields or re-project. Where they disagree, the model wins and step 4 ports the code.

Decision 136 ⑫ (owner, 2026-11-02; model change approved by the integrator as contracts owner, 2026-11-04) sets model 38:
token and invitation issuance, use and revocation become append-only records. One record kind, `token_issuance`
(`token-issuance@1` in `contracts/src/tokens.ts`), carries an `action` from the new R01 axis `token_action` (签发,
使用, 吊销), following `knowledge_space_grant` with `knowledge_grant_action` rather than one kind per action. The body is
a closed union of token issue, token revoke, invitation issue and invitation use; the subject is the id the body
carries (`tok_…` or `inv_…`), so no second axis is added. Bodies hold ids, accounts, actors, times, the label and the
client id, never a token, an invitation code or a hash of either; a revocation that member deletion performed names the
deletion's `operation_id`. R01 R[12] states the rule and R01 `changes38` the change. History before model 38 is not
backfilled. No protocol code, MCP tool or migration changes, and the skill protocol mirrors are unchanged.

Decision 146 (owner, 2026-11-04) sets model 39: B08 grows from each MCP call to each request that enters the Hub and each
round of a background task, with three new fields (steps, usage, client declaration) and rule R[5]: this diagnostic data is
kept 14 days, stays out of the record chain and is never grounds. Three new B08 axes: `step_type` (span, event, tool,
retriever, evaluator, guardrail; `generation`, `agent`, `chain` and `embedding` are left out, the Hub calls no model),
`step_level` (the four Langfuse levels) and `trace_origin` (the five entries). The rows are not records, so no record kind
is added; no protocol code or MCP tool changes, and `hub/telemetry/names.ts` holds step and usage names, which are not
vocabulary. B08 `changes39` states the change.

Decision 147 (owner, 2026-11-04) sets model 40: B08 F[14], the client declaration, adds the platform a client reports in MCP
`initialize` (`clientInfo.platform`). It stays diagnostic data under R[5]: it reaches `trace_spans.client_platform` only.
`ClientDeclaration` of `contracts/src/spaces.ts`, the name and version bound to a client's writes, does not change, so no
record, protocol code or MCP tool changes. B08 `changes40` states the change.

Decision 150 (owner, 2026-11-10) sets model 41: B07 R[10] says that when an accepted submission of a run issues its
requests, the requests the run's earlier submissions issued and nobody answered are void. The request record is not
rewritten: an appended record points at the later result. The display axis `request_status` gains `superseded` 已作废.
Requests another step closes are left: a criterion change's judgment, a dispatched job's disposition, a rerun of the run
and a repair asked of the pack's author. No record kind, protocol code or MCP tool changes. B07 `changes41` states the
change.

Decision 152 (owner, 2026-11-05; numbered 149 and model 41 on its branch, moved on when it reached main on 2026-11-10) sets
model 42: D05 R[3] stops answering neutrally when a business system's answer holds
unreviewed suspected credentials and shows that the object exists. The reader of that system gets "X exists, its content awaits
review" with the new protocol code `SOURCE_PENDING_REVIEW`, a workflow that only reads binds that observation, a run's manifest,
generated inputs and function views do not name the held answer, and a named administrator is asked to review it (B02 R[4]). `system@1` gets the optional
read field `object_route`, the JSON route whose answer is the object itself; a read without it, an answer that cannot show the
object and an echo of a credential the Hub sent stay neutral (B02 R[6]). R02 R[0], the display rule and `SOURCE_UNAVAILABLE`
follow. The four skill packs that mirror the protocol codes advance with them. No read tier, record kind or MCP tool changes.
D05 `changes41` states the change.

Decisions 150 and 151 (owner, 2026-11-06) set model 42: teams become real, and the acceptance of credential scan findings can
cover one business-system resource. A team is a named group of enabled accounts, kept as B04 assignment decisions only
(registration, membership, assignment of workflows and of resources), so no table, record kind or vocabulary axis is added.
R01 R[13] states the rule and R01 R[0] to R[2] and R[10] follow; an administrator may use every published workflow by
default, which is not an assignment and stays out of the tool annotations (R01 R[1], D06 R[4]). A business-system resource
is assigned to a team or to all members; the assignment governs new reads and an original's way into a team space (R01
R[13], D05 R[3]). Each team has its own knowledge space and memory, the team `team` being the existing space (K01 DEF, R[4],
R[9], R[13], R[15]; K02 R[6]); the sync protocol gets the capability name `team-spaces` and the request member `team`.
B02 R[4] and C04 R[6] let an administrator accept findings per source or per resource (B04 F[0], F[1], R[1]): within an
accepted resource a source is read at its own tier, the findings stay recorded and what rests on them carries
`possible_credentials` (B01 R[7]). When an acceptance is withdrawn or lapses, a product knowledge entry that rests on the
source shows 没有权限阅读 and gives no text (K02 R[8], D05 R[3], D06 F[3], R02 R[1], display rule 9). The axis
`audience_scope` gains `team_members`. No protocol code or MCP tool changes, so `protocol.ts` changes by `MODEL_VERSION`
only. `changes42` of the 17 changed elements states the change. Decision 152, the sandbox watchdog and the wording of the
dispatch refusal, changes no model text.

Decisions 153 and 154 (owner, 2026-11-06) set model 43: a workflow is made of skill modules, acceptance requirements and data
bindings. `skill@1` gains `modules`, `pack@1` gains `embeds`, and both stay optional, so every published pack still parses.
A module is the folder `functions/modules/<module>/` of a skill pack; `tools/gen-contracts.ts` copies it to
`functions/generated/skills/<skill>/<module>/` of each pack that embeds it, refuses an import that leaves the folder, and
`--check` reports drift and stale copies. No protocol code, record kind or vocabulary axis is added.

`CatalogSignature.access` (2026-11-10, optional, so every stored catalog entry still parses): the access level the source
grammar declares for a command, by its native name, with the reference of its declaration and the grammar, shaped like
`CatalogParam.native_type`. It is source evidence: `catalogCanon` builds a signature from its parameters only, so the level
is not part of the syntax an impact view compares. No code, record kind or vocabulary axis is added; which prompt accepts
which level is declared by a runner contract and checked by the workflow pack, not by the core.

Decision 159 on this line (owner, 2026-11-07) sets model 44: when a knowledge entry has no declared, judged, conflicting or
unread applicability field, the Hub stores and shows no applicability block and no per-field status (K02). Partly declared
entries still disclose the rest as undeclared. K02 `changes44` states the change.

Decision 153 on main (owner, 2026-11-11) sets model 43 there: W08 R[6] and record kind `result_summary` (`result-summary@1`)
append a projected summary beside each stored validation result so lists read the summary instead of the whole result.
W08 `changes43` states the change.

Decision 154 on main (owner, 2026-11-11, issue 194) sets model 44 there: B02 R[4] stops scanning source content for
credentials and stops retaining, refusing or sending it for review because it looks like one. Older `credential-scan@3`
records are not rewritten. B02 `changes44` states the change. In the merge this supersedes the scan-acceptance sentences of
this line's model-42 B02 R[4]; team spaces, `audience_scope.team_members`, K02 R[8] and B01 R[7] stay.

Decision 157 on main (owner, 2026-11-11, issue 34) sets model 45 there: C02 and T01 name the generic skill pack in prose;
C02 R[3] says the core imports no product-pack code and records `directory_skill` when it uses a skill through its public
entry. C02 and T01 `changes45` state the change. This line's model-43 skill modules and embeds remain.

Decision 158 on main (owner, 2026-11-12) sets model 46 there: shared console words only — `attribution`/V04 原因归类,
`pitfall` 常见误区, team-source 确认, `sync_mode.local` ui 仅保存在客户端设备, display rule 完整记录以它为准, and 退役
instead of 下架. V04/K02/B02/K01/T02 `changes46` state the change.

Decision 159 on main (owner, 2026-11-11/12, issue 194 step two) sets model 47 there: B02 F[6]/R[11] masking dictionary
(`masking-dictionary@1` in `contracts/src/masking.ts`), applied when reading a business system through a connector.
B02 `changes47` states the change.

Decision 160 on main (issue 241) sets model 48 there: display rules only — a dynamic layer that never ran keeps the unknown's
own mark, and absent values say why they are absent (never a dash).

### Model 50 (merge 2026-11-12)

Merge of this line's models 42–44 with main's 41–48 into unused version 50 (49 reserved for #341). Keeps this line's teams,
skill-module composition, empty-applicability omission and `team_members`; takes main's request void, result summary,
directory_skill, no credential scan, masking dictionary and display rules; takes main's six shared vocabulary labels for the
console; keeps 裁定清单 (not 台账). Decision-number collisions (this line 150–159 vs main 150–160) are listed for the docs
agent. B02 `changes50` carries the merge note.

### Model 51 (merge #341, 2026-11-12)

Merges decision 161 (mainline model 49) into model 50: B02 R[4]/R[6], C04 R[6], D05 R[3], R02 R[0], V03 R[12] and display
rule 9 drop the review, acceptance, withdrawal and pending-review request of credential findings; old holds stay held,
old acceptances stand, and reading the object again is the way out. Protocol code `SOURCE_PENDING_REVIEW` keeps its code
with new text. Team spaces, skill-module composition, empty-applicability omission and `team_members` from model 50 stay.
B02/C04/D05/R02/V03 `changes51` state the change.

## Team identity and assignment boundaries

The approved team identity contracts export `TeamId` and `TeamAssignmentSubject` through `contracts/api.ts`.
Their generated schemas are `team-id@1` and `team-assignment-subject@1`; team IDs match
`^tm_[0-7][0-9a-hjkmnp-tv-z]{25}$`. Resource use assignments use generated `resource_assign`.

The approved cipher-identity completion adds mandatory sealed_sha256 to SecretUse and exposes
SecretCipherIdentity (name, version, sealed_sha256) for vault material and cache-key consumers.
It identifies authenticated ciphertext bytes, not a digest of the value; it never becomes rec: or
src:. Metadata schemas and ordinary variable uses stay unchanged. No sequence/UUID field is added.
Missing cipher identity is refused rather than using a name/version fallback. The records owner
supplies the same authenticated row identity in material; cache/stop callers consume the whole tuple.
Model wording remains untouched pending separate Boss review; runtime cache behavior is tested by
its owners, while contracts tests cover required identity and unchanged metadata/ordinary bytes.

## C7：六工具输出扩展（2026-11-13）

现有 `TOOLS: ToolDefinition[]` 只克隆各工具的 `output`，根对象和嵌套对象均接受并保留额外字段；
已知字段、union 分支与 refinement 仍校验。输入及共享 record schema 保持严格；六工具的输入由
`.github/checks/tool-input-stability.ts` 守着，说明文字不存基线摘要（决定 217）。
不引入工具名 registry、枚举或 C5 依赖，也不更改模型文本。

克隆依据锁定的 Zod 4.6.7 源码：`core/util.ts` 的 `clone` 保留构造器，`parent: true` 保留描述元数据，
`core/schemas.ts` 从 `def.checks` 执行 refinement。当前六输出图有 220 个对象、62 个 union，
没有 lazy 或递归 schema；本实现不宣称支持将来的 lazy/递归输出，增加此类形状时须重新核验克隆。
旧 C7 的 lazy getter 不会深克隆、递归后才登记副本的问题不在当前图上。生成使用当前 210 文件集，
仅 `tools.json` 的输出对象 `additionalProperties` 改为开放。AJV 无法表达的 refinement 仍明确只由 Zod 拒绝。
