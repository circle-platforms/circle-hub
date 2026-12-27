# hub/server

## Sharing and personal publication (decision 134)

The console has a share action on the owner's verified entry and `/console/knowledge/submissions` for the owner's merged
or rejected receipts, with generated status text, registered codes and safe reasons. Team entries disclose submitter,
time and original entry address. A submitter can withdraw their own team copy; administrators can withdraw any team
entry. Entry and result views derive current withdrawn-ground notices without changing historical record bodies.

Workflows and generic skills each separate personal and team listings. Personal detail URLs keep `/console/packs/<id>`
and add `?space=<owner>` so equal ids remain independent; catalogs, task titles, search and JSON views keep that namespace.
`/console/packs/-/publish` stages and checks a personal zip, then confirms publication within 30 minutes and rechecks it.
The reserved `-/` path does not hide an existing pack whose id is `publish`. `/console/packs/do/` actions manage the owner's
stage, grants, revocation, retirement and team promotion. They reuse password sessions, first-change restrictions,
same-origin, CSRF, multipart/size limits and owner-bound stages; no administrator command bridge is used for member writes.
Promotion still checks team publish rights. Hover explanations disclose server backups and current grant boundaries.

The six-tool MCP interface remains unchanged in count. `upload_file.share_entry` returns a safe receipt with team version
and address, or registered refusal code/reason; `withdraw_entry` appends withdrawal state. `start_run.pack_space` selects a
personal workflow, and `get_nodes` reads an authorized pack or declared file using `pack`, `pack_space` and optional `file`.
Pure generic skills expose their SKILL.md without inventing acceptance requirements. Actual result readers must have every
underlying ground read right. Binding an ordinary own upload declares it to that run's readers only; personal-space
originals and personal-credential sources keep their independent restrictions. Per-result state is rechecked for raw `rec:` reads,
and text/structured replies expose live withdrawal qualifiers. Username/password remains the only console sign-in for
all roles; bearer tokens only authenticate MCP/Circle connections. No Circle repository or synchronization code changes.

Personal workflow runs cannot unlock named documents, including retained runs with an old input declaration. Their
publication/start gates exclude business-system inputs, leases and external effects; administrators use the same
personal capability boundary. Team workflows retain assignment-based access.

## Console spaces (decision 133)

Decision 135 replaces the former columns with one space panel, shared with workflows: all, personal, shared with me,
then team. Empty received groups disappear. Directory trees use current read permissions, product titles and hierarchy
names; narrow screens use a row of scope tabs. Knowledge and memory retain their selected view and scope in links.
`/console/knowledge/space` browses a selected immutable root,
its paths, entry grounds/current state and history. Owners add entries, replace or withdraw them, import originals and
append/revoke read-only directory grants. Team administrators import from team-observed sources or declare their own
ordinary uploads, and may withdraw team entries. Product browsing remains under virtual product mounts with its original permissions.
`/console/knowledge/space-diff` selects two history roots, defaulting to previous/current; product versions are labeled
separately. Search has four generated knowledge scopes, and every result marks its visibility. Private originals at
`/console/knowledge/source` recheck path authorization; administrators have no implicit access.

Owner form actions under `/console/knowledge/do/` use the signed-in password session, own-origin and CSRF checks;
first-password-change restrictions apply before every route. Only administrators adjust capacity from Team, which
reveals the quota without opening the member's content. Forms and imports have byte limits; personal originals create
no drafted entries. Hover text states visibility, non-recoverable prior reads after revocation and inclusion in server
backups. Synchronization and signing remain later phases, without a seventh MCP tool.

## Space tools (decision 133)

The server still publishes six MCP tools. `upload_file` takes exactly one of `file_path` (base64 bytes), `personal_entry`, `share_entry` or `withdraw_entry`.
The latter carries caller-authored kind, statement, data, optional applicability/path, and reference/quotation grounds;
missing grounds remain unverified. `replaces`, `expected_version` and `reason` support append-only edits. Its receipt
returns the space root, content id, status and exact tree address. File imports with `space=personal` store a private
original only; the Hub drafts nothing. Ordinary run-file uploads retain their behavior. Personal writes have no blanket
idempotent annotation, because a stale version or duplicate entry may be refused.

`get_nodes` accepts `space=team` or a personal owner id and defaults standalone reads to the caller. `search` plus generated
`scope` (personal/team/shared/all) is standalone only, with bounded cursor pages. With `paths` it searches only the entries at or
below them, and not the knowledge bases, which no path leads to; an empty list of paths is no list. `coverage` says how many entries
were listed up to the page and found in all, and its note names every version line and space that was searched with its count. What
the first page left out of the knowledge bases keeps the later ones from being told as complete.
With `run`, search is refused by the
registered `SPACE_SEARCH_IN_RUN` code; address reads use the run's frozen roots and initiator permissions. What was asked for and not
read is in `warnings`, in the text and in the fields: a path that is not there (`SOURCE_ABSENT`, with the first level that is
missing), one the account may not read, a part that was not searched, and the personal knowledge that an account keeps on its own
devices only. Where nothing that was asked for may be read, or no path of a search is there, the call is refused with that code. No
answer calls absent what was not looked at. `resolve_reference` says so too: a root without a command tree, a tree that is not
complete or that a preview in the run does not load, and the sources whose text the caller cannot read are named instead of “not found”
(`hub/runs/engine/preview.ts`). `resolve_reference`
reads space tree addresses and admitted constituent sources as well as legacy product roots. Node and exact-entry text disclose verification status, grounds and quotations because clients consume the text answer. Current grants are checked
again when an old address is used, and a raw `rec:` space record cannot disclose an ungranted directory.


Decision 132, item 2: the 工作流 navigation entry retains `/console/packs` so existing links stay valid. The page separates
工作流 from 通用技能 using generated kind labels and title hover explanations. Workflow details show acceptance requirements
in a full-width section above checks and version controls; the old stage graph is removed. Publication states derive from
the existing catalog fields through the generated `pack_status` display axis.

Decision 132, item 3: knowledge lists 产品知识来源 and connections lists 业务系统接入, with details returning to the matching
place. These lists use the existing permission-filtered pack catalog. Product lines come only from the active declaration
for the displayed version; absent metadata stays unknown. System mappings show existing resource bindings and their actual
versions without calling business systems. Members retain their existing knowledge access; the move grants no catalog rights.

Decision 132, item 4: server-owned console, CLI and answer text use the new display terms. Publication still uses the same
upload/check/publish commands and authorization; `?kind=product` and `?kind=system` select the title and return location.
Staged results retain the uploaded manifest's actual kind for display, without rewriting it or changing API payloads.
Stored records, author-provided content and diagnostics supplied by other packages are shown without rewriting their text.

Decision 132, item 5: after a successful console-bridged `user password-reset`, the console clears only that account's
`account:<username>` login-attempt counter. A refused form or failed command clears nothing; other accounts and peer-based
backup-login limits retain their counters. The existing administrator checks, command bridge and first-change requirement apply.

Decision 130, second round item 5: `user list --json` emits public account fields only (no password material or tokens). The installer uses it after deployment migrations to distinguish existing administrators from incomplete initialization.

Decision 130, second round item 4: `circle-hub user password-reset <user>` uses the host operator’s administrator identity, generates a one-time initial password and requires its first-use change. It appends the existing password-change history and revokes console credentials; account-bound MCP tokens remain valid. This command also recovers the sole administrator before the initial password was changed. Team resets run that command through the management bridge at `POST /console/admin/do/password-reset`; the old direct page reset route is absent. Administrator backup failures have separate counters for each socket peer; username failures still share the account counter across sources.

Decision 130, second round item 3: Chinese account, login and credential instructions consistently use “密码”, including console forms, CLI output and errors. Legacy source words remain recognized by the credential scanner.

The MCP server, the console (read-only pages, and management for administrators: decision 122), the HTTP surface and the server CLI of the Hub. Model elements: D05 (uniform
response), D06 (the six tools), B08 (call log), R01 and R02 (roles, visibility); brief sections 3, 6 and 9. The server is
built against the ports of `hub/ports.ts` (RunsService, KnowledgePort, WorkflowStore, PackCatalogPort,
ResourceCatalogPort), the run engine's extras (`ServerDeps.runsDetail`) and the real phase 1 packages (records, refs,
rules, config, platform); the console uses the pure `itemCell` of `hub/runs/api.ts`. The assembly (`hub/server/assemble.ts`
and `hub/server/assemble/`, its own README) plugs in the real runs, knowledge and connectors packages and registers the
administrator commands of `cli-admin.ts`.

| File | Content |
| --- | --- |
| `api.ts` | `ServerDeps` (with `runsDetail`), `HubApp`, `AppOptions`, `AssembleFunction`, `CommandAssembleFunction`, `CommandIo`, `AssemblyModule`, `CliCommand`/`registerCommand`, `ServerCallContext`, `TextContext`; re-exports `createApp`, `main`, `serve` |
| `app.ts` | `createApp(deps, options)` → `{ handler, listen(), close(), release }`: the request target parsed once, routes, Host and Origin checks, `/healthz`, the body budget, graceful close |
| `mcp.ts` | `POST /mcp`: bearer token per request, bounded body, one JSON-RPC request per POST, one SDK `Server` + stateless JSON transport per request, call-log lines; the handlers of `resources/*` and `GET /mcp?stream=resources` hand over to `mcp-resources.ts` |
| `mcp-resources.ts` | the MCP resources: the three address forms, `resources/list`, `templates/list`, `read`, `subscribe`, `unsubscribe`, the in-memory subscription broker and the `text/event-stream` of `GET /mcp?stream=resources` |
| `tools.ts` | the six tools: input parsing, server-owned semantics, delegation, output validation, isError, annotations per caller, the text context of each answer |
| `for-model.ts`, `text.ts`, `admin-fixes.ts` | what a tool says to a model, in English: the one place where the English that stands beside a Chinese text takes its place, the content text of every tool, whole (decisions 157 and 158), page cursors, the next step an administrator can take himself |
| `claims.ts` | the Chinese words for claims in `DISPLAY_ORDER`, terminal symbols and kinds, item cells and counts, for the console and the command line |
| `readers.ts` | the refs `SourceReader` on `Artifacts.source` and the `RecordReader` with R02 visibility |
| `notes.ts` | admin notes and operator log text that records accept (no NUL, no lone surrogate, cut between code points) |
| `upload.ts` | strict base64, media types (given, by name, sniffed), the parser structure summary |
| `trace.ts`, `http.ts`, `release.ts`, `archive.ts` | W3C traceparent, Circle-Session-Id, loopback rules, body limits/budget, `release.json`, deterministic POSIX ustar/gzip tarballs, RFC 9110 `ETag`/`If-None-Match` (`304`), `Cache-Control: immutable`, and `Vary: accept` on CAS `/run-export/*/sources/<sha>`, `/knowledge`, and `/local-tools/<pack>` |
| `console/` | sign-in, sessions, CSRF, CSP and the eight places of the design canvas: overview, tasks (list, waterfall and the run's record), knowledge, workflows (with generic skills), connections, records, team, settings; the four operations and the command dialogs; `style.ts` the stylesheet, `ui.ts` the blocks, `status.ts` the task result |
| `main.ts` | `serve [--migrate-only] [--migrate]`, `loadServerConfig` (serve refuses the operator token, commands accept it) |
| `cli.ts` | `main(argv)`: user, token, logs, run, platform delegation, `registerCommand` |
| `assemble.ts`, `assemble/`, `cli-admin.ts`, `testing-real.ts` | the assembly module (`assemble` for serve, `assembleCommand` for one command, `registerCommands`), the administrator commands and `operatorAdmin`, the real Hub for acceptance tests: see `assemble/README.md` |
| `docs.ts` | named documents (C4 of the device-pack core): `doc put/list/show` and the `doc:doc:` external ids answered by the Hub's own reader for runs of packs that declare them; a name that is not there is refused with the names the caller may read, an identity written wrong with what is wrong in it (never as a missing resource); see the module's header |
| `kits.ts` | the kits in use, which are named documents too, and the `kit:component` and `kit:libraries` external ids of the runs that install them (see "Kits in use") |
| `errors.ts` | `AssemblyMissingError` (a placeholder module, or one without the part a command needs), `UsageError`, `CliError` |
| `fakes.ts`, `testing.ts` | in-memory fakes of the ports and of the engine's extras, `createTestServer()` / `fakeDeps()` for tests |

## The HTTP surface

For a disposable Linux VM with `ip` and permission to execute `sudo -n ip`, run
`SYNTHETIC_VM_NETWORK_TEST=1 node --test hub/server/linux-listen-vm.ts` to exercise a real internal listener without an external system. It refuses to run unless the hostname is `lima-synthetic-hub` and the flag is present. The explicit
VM-only test creates a uniquely named dummy interface with the documentation address `192.0.2.77/32`, confirms the route
is local, supplies fake authentication dependencies, checks Host/Origin and health/port behavior, and removes only its
own interface in cleanup. It prints the randomly chosen interface name so an operator can remove that exact interface if
SIGKILL or a VM crash prevents cleanup; never delete other interfaces. It refuses an already-used address and refuses to contact it unless its route is local. This
script is deliberately outside the ordinary unit-test glob because changing a VM network interface is a privileged test
operation. A successful run does not establish an actual server deployment or connectivity to an enterprise system.
Antigravity independently reviewed the implementation at commit `d33b18655161bfeaeeaa2369c05a78bbb34de151` and
reported PASS after a read-only source review and synthetic checks. This review is not evidence of a deployment to the
target server. In particular, the VM check injects fake principals and call logging; its successful MCP initialization
does not validate a real identity store, colleague's Circle, actual credentials or the target network.

The default is loopback `127.0.0.1`; a specific internal IP requires an explicit allowed-host list. Wildcard and public
listeners are refused. The port comes from `CIRCLE_HUB_PORT`. With `CIRCLE_HUB_HTTPS_PORT` (owner decision 121) the app
opens a second listener with the certificate of `<data dir>/tls` (`AppOptions.tls`, read by `serve` before anything
starts) and serves the same routes there. Each listener answers only to its own authorities: an HTTPS name sent over
plain HTTP, or the reverse, is a 403. A request that arrived over that listener is secure for the console (the
`__Secure-` cookies with `Secure`), as one from the configured TLS proxy is; the HTTPS origins join the console's own
origins. `ListenInfo.https` gives the listening address. The request target is parsed once and never throws (`parseTarget`): an origin-form target is always a
path on this server, so `//x/mcp` is the path `//x/mcp` (404), never an authority `x` with the path `/mcp`; an absolute
`http://` target without user information is served by its path; anything else (`*`, a URL the parser refuses such as
`http://a:b/`) is 400 with `connection: close`. A request whose handling fails anyway is logged and answered 500; no
request can leave a rejection nobody handles. Every request then passes two checks, on every route:

- **Host** must exactly match an allowed name and listener port; loopback defaults retain `127.0.0.1` and `localhost`.
  The authority of an absolute-form target must also be allowed; a missing or other Host is 403 (DNS rebinding).
- **Origin**, when present, must match the declared origins; the default loopback listener keeps its existing loopback
  origin behavior. An explicit HTTPS proxy origin is accepted only on its distinct declared authority; no forwarded
  header changes this check. `null`, paths and other hosts are 403. Console form posts must match the current request Host.

The console distinguishes a request through the configured HTTPS authority and trusted proxy peer from direct HTTP.
HTTPS login and session cookies use separate `__Secure-` names and the `Secure` attribute; server-side nonces and
sessions are bound to that channel and cannot be replayed by renaming a cookie on direct HTTP. Direct HTTP keeps its
separate, non-Secure cookies for compatibility: anyone who can observe that connection can capture the credentials or
session, so use network restrictions or the explicitly configured TLS proxy. A trusted proxy peer is an IP boundary,
not authentication of a particular process. The proxy must terminate TLS, preserve the declared HTTPS authority, and
never forward plaintext client traffic under that authority; the Hub does not inspect TLS on its HTTP backend socket.

For a Circle MCP connection, use Streamable HTTP (`"type": "http"` in `mcpServers`), use this service's `/mcp` endpoint, and ensure the URL's
host exactly matches the deployment's allowed-host declaration (and its HTTPS proxy origin, when applicable). MCP still
requires a valid Bearer token on every request; a client gets one through the MCP standard authorization (below) or from
an administrator (`circle-hub token issue`). `/healthz` and the authorization's metadata and endpoints are unauthenticated.

Routes: `POST /mcp`; `POST /components/<id>/mcp` for each hosted component (below); `GET|HEAD /healthz` (no token, `{"status":"ok","release":<id or null>}` with the id of
`release.json` in the code root, so a deploy tells the new process from the old one; a `release.json` that is not a
`circle-hub-release@1` record refuses to start); the standard authorization's `/.well-known/oauth-protected-resource`,
`/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-protected-resource/components/<id>/mcp` for each hosted
component, `/.well-known/oauth-authorization-server` and `/oauth/{register,authorize,
token,revoke}`; `/console/**`; `GET /` (a browser given the Hub's address) 303 to `/console`; anything else 404. Responses carry `nosniff`,
`no-store`, `Referrer-Policy: same-origin`, `X-Frame-Options: DENY`. The referrer policy is `same-origin`, not
`no-referrer`: under `no-referrer` a browser sends `Origin: null` with every form POST (Fetch, "append a request Origin
header"), so nobody could sign in to the console; requests to other origins still get no referrer.

**The token a start_run answer hands the model** (`client_token`, R01 R[16]) is the member's own for twelve hours and is taken only
where the model acts as the member or fetches what its tools need: `POST /mcp` (and its resource stream), `POST /components/<id>/mcp`,
`/local-tools` and `/run-export`. Every other route that takes an access token refuses it the way it refuses a console session's token,
before any body is read and before any effect: the interfaces of the member himself (`/api/bot/v1` with its files, sessions, shares and
saved secrets) with 403 `BOT_CLIENT_FORBIDDEN`, and the personal sync API (`/api/sync/v1/**`) with its 401 `SOURCE_UNAVAILABLE` and the
same sentence as `detail`: "无权限：发给模型的短期令牌只用于一次运行的工具和本地工具，不能用于此入口。请使用成员自己的访问令牌。" (`MODEL_TOKEN_REFUSED`);
the console takes console sessions only. The rule has one place, `authenticateAccessOnly` in `access-auth.ts`: it answers `model_token`
unless the call passes `ACCEPT_MODEL_TOKEN`, which the four routes above do and nothing else does, so a route added later refuses the token
until somebody decides otherwise there. `model-token-routes.test.ts` lists the routes from the code's own tables, checks both answers for
each, and fails for a file of this package that authenticates an access token and is not listed. Not a route, and left as it was: the
`circle-hub` commands on the Hub's own machine check the token they are given (`CIRCLE_HUB_TOKEN`) with `principals.authenticate`, which
takes any live token, a model token included; they need the database and the data root, which a client on another machine does not have.

**What the Hub remembers of the tokens it handed out** (`model-token.ts`). Only their digests are stored; the values stay in process
memory, by account and by the token the call came with, so that a later start_run of the same caller is handed the same token while
more than two hours of it are left and `tokenIsLive` (a read that records no use of the token) says it is live. Calls of one caller
and one calling token that arrive together share one issuance, so a client that starts several runs at once is handed one token,
not one each. Handing a token out cannot fail a start_run whose run already exists: when the issuance or the check of the kept token
fails, the answer has no `client_token`, the administrator's note names the failure (never a token), and the next call tries again.
A call that came with the bot host's credential has no token id and is handed none, as a call made with such a token is.

A model that holds a handed token can write it into what it sends, and a submission is stored as received in records that are never
rewritten, so a request body that quotes a live token the Hub handed the caller (any of his, not only the one of the request) is
refused with the words and the status of the guard for the token the request came with (`TOKEN_IN_REQUEST`, HTTP 400, JSON-RPC
-32602): before anything in it is handled or stored, at `/mcp` and at `/components/<id>/mcp` alike, with a transport-failure line in
his call log whose administrator reason says what and never holds a token (`token-echo.ts`). A token that was revoked meanwhile is
harmless and passes; when the table cannot be asked, a quoted token counts as live. Limits: the Hub keeps only digests, so a token
handed out before the Hub's last restart is no longer recognised in a body; and a token written inside base64 (the content of an
uploaded file) is not the text the check looks for.

**Body budget.** Each `/mcp` body may be as large as `limits.maxRequestBytes`; over all requests the process holds at most
`AppOptions.maxInflightBodyBytes` (default four times the request cap) of request bodies, from reading until the request is
answered. A declared body that does not fit, or a chunked one that stops fitting, is answered 503 with `Retry-After: 5`
and `connection: close` before the rest is read (logged as a transport failure).

`close()` stops accepting, closes idle connections, waits for requests in flight (`closeTimeoutMs`, 10 s by default),
closes every connection, then waits again (`closeGraceMs`, 15 s by default; both fit launchd's `ExitTimeOut` of 30 s) for
the handlers it cut off, so their call-log lines are written before `serve` stops the sandbox and closes the records; what
still runs after that is named in the operator's log. It never stops the database.

## MCP standard authorization (decision 125)

Owner decision 125 (2026-11-01, the seven open items of the interface doc confirmed as assumed): the Hub is both the
protected resource `/mcp` and its authorization server, by the MCP authorization specification (OAuth 2.1 with PKCE;
RFC 8414, 7591, 8707, 9728, 7009, 9207), in `oauth.ts`, with no new dependency.

- **Discovery.** An unauthenticated `/mcp` answer carries `WWW-Authenticate: Bearer realm="circle-hub",
  resource_metadata="<origin>/.well-known/oauth-protected-resource/mcp"`, plus `error="invalid_token"` when a token was
  sent and does not work (the body stays the same for every reason). The resource metadata names `<origin>/mcp` and this
  Hub as its authorization server. The endpoint of a hosted component answers the same way with the metadata of its own
  address (`<origin>/.well-known/oauth-protected-resource/components/<id>/mcp`, whose resource is `<origin>/components/<id>/mcp`),
  so that a client that was given only that address signs in there; the authorization and the device endpoint take such an
  address as `resource` and refuse any other. The token is the member's Hub token either way, and every MCP endpoint of the
  Hub takes it (D06 R[8], decision 221). The authorization server metadata, one for all of them, offers the authorization code with PKCE S256 and
  the device code (`device_authorization_endpoint`, RFC 8628), public clients only (`none`), no refresh token, and the
  `iss` response parameter. `<origin>` is the scheme of the
  channel and the Host the request came with (already checked against the allowed hosts).
- **Registration** (`POST /oauth/register`, RFC 7591): JSON; what the Hub does not support is replaced, not refused
  (RFC 7591 3.2.1): every client is public (`none`, no secret, whatever method was asked) and gets the authorization code,
  and the device code when its `grant_types` ask for it; a client whose `grant_types` or `response_types` leave the
  authorization code out is refused, so a client that only uses the device code still registers a redirect URI. Grant
  types are not stored with a client: the token endpoint takes either grant from any registered client. Redirect URIs are sent in the form
  a URL parser writes them (they are stored, shown and matched as sent), and are https to a plain DNS name or IP
  address, http on a loopback address (any port at authorization, RFC 8252 7.3) or a private-use scheme named by a
  reversed domain name (`com.example.app:`, RFC 8252 7.1, which leaves out the operating system's handlers such as `tel:`
  or `ms-msdt:`), never a fragment or user information. At most 20 registrations per sender and 100 in all in 10 minutes
  (then 503 `temporarily_unavailable`); a client that obtained no token within a day is removed at
  a later registration. The self-chosen `client_name` loses control and format characters, keeps 100 characters, and
  labels the client's token.
- **Metadata (`/.well-known/oauth-protected-resource*` and `/.well-known/oauth-authorization-server`)**: neither document advertises `scopes_supported`. The Hub grants no OAuth scope (model 95 removed the `bot` scope gate, which advertised `["bot"]` only while a bot model was enabled), so there is nothing to advertise (RFC 8414 3.2, RFC 9728 3.2).
- **Authorization** (`GET /oauth/authorize`): every refusal (an unknown client, a redirect URI that is not registered, a
  response type other than `code`, no PKCE S256, a resource that is not this Hub's `/mcp`) is an error page and never a
  redirect: a client registers its redirect URIs itself, so redirecting before anybody looked at the request would make the
  Hub an open redirector (RFC 9700 4.11). A space-separated `scope` is read only for the registered `token_scope` entries (`bot`), so that the token answer can say nothing was granted (see Token); any other value is ignored. An accepted request is kept in memory for `AUTHORIZATION_REQUEST_TTL_MS`
  (10 minutes; at most ten open per client and a hundred per sender, the oldest of that client or sender ending first, and
  5000 in all, beyond which new ones are refused rather than evicting others) and the browser goes to the console's authorization page `/console/authorize/<request>`
  (under `/console`, so the console session cookie is sent) with a cookie scoped to that page (`circle_hub_authorize`,
  SameSite=Lax, 10 minutes): the request belongs to that browser, and to every other one it does not exist, so nobody can
  finish, or watch, a request another browser identified itself on. The confirmation page names the client and the account and asks to allow or refuse; it has no `bot` choice (model 95), and an approval records no scope whatever the request asked for.
- **Token** (`POST /oauth/token`, form encoding, each parameter once): the code is used once, within
  `AUTHORIZATION_CODE_TTL_MS` (2 minutes), by the client it was issued to, with the same resource, the PKCE verifier of
  its challenge, and the same redirect URI when the authorization request named one (RFC 6749 4.1.3); an account that
  went away meanwhile is `invalid_grant`, never a 500; a code presented again, by any client, is refused and the token it gave is revoked
  (RFC 6749 4.1.2), also when the first exchange is still under way (it then revokes what it issues) and whatever the
  account's state. Client-supplied `scope` on `/oauth/token` is ignored and the issued token records none (`tokens.scope` stays `{}`; the column, the `token_scope` axis and the optional `scope` of `token-issuance@1` remain only so that tokens issued before model 95 read as before). The answer omits `scope` when the authorization request named no registered scope, and carries `"scope": ""` (RFC 6749 5.1: what was granted differs from what was asked) when it named `bot`. The personal bot endpoints under `/api/bot/v1` (`POST /api/bot/v1` and `GET`/`PUT /api/bot/v1/files/<sha256>` among them) take any Hub access token, direct or issued by this flow, with no scope check (`canAccessBot` is always true): a member whose bot an administrator has not enabled gets `503 BOT_DISABLED` from them, a console session credential is refused with `403 BOT_CLIENT_FORBIDDEN`, an unauthenticated request gets `401`, and no answer carries `insufficient_scope`. A token issued earlier with the `bot` scope keeps working as before.
  The answer is an ordinary Hub token (`Bearer`, no `expires_in`, no refresh token) issued by the account to itself,
  labelled with the client's name and bound to the client (`tokens.client_id`). Hub tokens are checked against the records
  on every request, so revocation is immediate: disconnecting a Circle is revoking its token (`circle-hub token revoke`).
- **Revocation** (`POST /oauth/revoke`, RFC 7009): whoever holds a token revokes it by its value; an unknown token gets
  the same 200.
- **Device code** (RFC 8628; owner, 2026-11-09: a client signs in without opening a browser itself or taking a redirect,
  as GitHub's device login does). `POST /oauth/device_authorization` (form encoding) takes a registered `client_id`,
  optionally the `resource`, which must be this Hub's `/mcp` (`invalid_target` otherwise), and optionally space-separated `scope`
  (read as in the authorization request: `bot` is recognized, any other value is ignored, and no scope is granted). It answers
  a 43-character `device_code`, a `user_code` of eight letters of twenty consonants shown as `XXXX-XXXX` (about 34 bits),
  `verification_uri` `<origin>/console/device`, `verification_uri_complete` with `?user_code=`, `expires_in` 600 and
  `interval` 5. Device requests live in memory for `DEVICE_REQUEST_TTL_MS` (10 minutes) with the same bounds as
  authorization requests (ten per client, a hundred per sender, 5000 in all). A person types the code on
  `/console/device` (any case, with a space or a dash; the form carries a one-time nonce in the `circle_hub_device`
  cookie, SameSite=Strict, and is taken from this console's own origin only). Ten codes per sender in 15 minutes, right or
  wrong, then 429, so codes cannot be guessed at speed. A code of an undecided request opens an authorization request for
  it, bound to that browser with `circle_hub_authorize` exactly like one from `/oauth/authorize`, and the browser goes to
  `/console/authorize/<request>`: the same confirm page for the account signed in to the console, which shows
  the user code to compare with the client's and warns against a code sent by someone else, instead of a redirect URI. The
  decision redirects nowhere: the page says how it was decided, and the client's next poll of `/oauth/token` with
  `grant_type=urn:ietf:params:oauth:grant-type:device_code` gets it. Until then the poll answers
  `authorization_pending`, and `slow_down` (the interval grows by five seconds) when it comes sooner than the interval.
  After the decision it answers `access_denied` once, or an ordinary Hub token once (the same kind and label as from a
  code). After that, and for another client's device code, it answers `invalid_grant`; after the lifetime it answers
  `expired_token`. When two browsers typed the same code, the first decision counts; the other page says the code was
  handled.
- **The account** (decision 212, the owner on 2026-12-02): the device page and the authorization page need a console
  session. A browser without one is sent to `/console/login?next=<the page>` and comes back after signing in with the
  account's name and password; an account that still has its initial password changes it first, is signed out by the
  change and signs in again with the new one. The page to return to travels in `next` (always through `safeNext`: a path
  of this console with its query, so the user code in the address of the device page comes back with it) and survives
  every step between: a wrong password and a refused new password (policy, confirmation) show their form again with it,
  the password form posts it as a field, an expired sign-in or password form and a password page without a session link
  or send to the sign-in that leads back to it, and so does the link after the change (`signInAddress`,
  `console/console-http.ts`). The pages that tell a member how to connect (我能做的事, and 添加成员 for the administrator) say
  that a client of the device code shows a code to type after the sign-in and that a client of the authorization code shows
  none and goes to the confirm page. Invitation codes are retired: `circle-hub user invite`, the console's
  签发邀请码 and the `invitations` table (dropped by migration 7) are gone. Requests and codes live in memory and end
  with the process, like console sessions.

Wire errors and descriptions are OAuth's own (ASCII, RFC 6749 5.2), not Hub codes. Circle's own client (the frozen
baseline) has no OAuth yet; until the generic MCP-client improvement lands in the Circle repository, Circle connects with
an issued token, while any client with the standard authorization connects by signing in on the authorization page.

## MCP (D05, D06)

Official SDK 1.32.2, streamable HTTP in stateless JSON mode: one low-level `Server` and one
`WebStandardStreamableHTTPServerTransport` per HTTP request; the body is read by the server (cap
`limits.maxRequestBytes`, declared or streamed; over it is 413 before parsing, `connection: close`), decoded as strict
UTF-8 (anything else is 400 / -32700, never decoded with replacement characters: RFC 8259), parsed, and handed to the
transport as `parsedBody`. **One JSON-RPC message per POST:** a JSON array (a batch) is 400 / -32600 before anything runs.
MCP 2025-06-18 removed batching, and in a batch two requests sharing an id, or a `notifications/cancelled` of a sibling,
would run calls that the call log and the HTTP answer never see. A GET is 405 (no SSE stream) except `GET /mcp?stream=resources`, the one stream, which carries resource notifications (see Resources below); DELETE and other methods
405, a non-JSON media type 415, a body that is not JSON 400. The `Authorization: Bearer <token>` header is authenticated
on every request (`Principals.authenticate`): missing, unknown, revoked, disabled or another scheme give the same 401 body
with `WWW-Authenticate: Bearer realm="circle-hub"`, so revoking a token or disabling an account takes effect at the next
request. The token and cookies are not forwarded to the transport.

`initialize` answers `serverInfo.name = circle-hub`, `instructions = SERVER_INSTRUCTIONS` and two capabilities,
tools (`listChanged: false`) and resources (`subscribe: true`, `listChanged: true`; see Resources below). `tools/list` gives the six tools with title, description, `inputSchema` and `outputSchema`
exactly as published in `contracts/generated/tools.json`, and annotations from `annotationsFor`: `start_run` is
open-world for a caller when start_run reads an external system for them (D06 F[2], D03 R[6]): an assigned pack has an
input slot accepting `system:type` (no slash) of an external system, or its workflow binds expected sources at start_run
(`expected_sources`, loaded with `WorkflowStore.forUser`); a pack that cannot be loaded counts as reading outside. The
Hub's own knowledge views (`knowledge:impact|facets|index`, system `knowledge`) are bound like external objects but read
inside the Hub, so a pack whose inputs take only them stays closed-world (`readsOutside` of `tools.ts`). For such a caller
the annotations equal `tools.json`.

**Resources** (`mcp-resources.ts`; its access rules mirror B08 and D05 R[3]): `initialize` declares `resources: { subscribe: true, listChanged: true }` beside `tools: { listChanged: false }`. `resources/list` (200 to a page, `cursor` carries the offset) lists, for the products the caller may read, the `circle-cache://<product>/<version_key>` manifest of each cached version and the `circle-knowledge://<system>/<locator>` address of each original in it, and the knowledge bases the caller may use as `circle-flow://<flow_id>`; `resources/templates/list` gives the three templates. `resources/read` answers the manifest (`knowledge-version-manifest@1`, JSON), an original (the cached bytes, checked against size and SHA-256 first, else a read through the connectors with the caller's own rights; `_meta.cached` tells which) or a base's definition, as `text` for a text media type and as a base64 `blob` otherwise. An address that does not exist and one the caller may not read get the same `InvalidParams` answer naming `SOURCE_UNAVAILABLE`, and `resources/subscribe` makes the same checks. The notifications `notifications/resources/updated` (with `uri`) and `notifications/resources/list_changed` go to `GET /mcp?stream=resources` (`text/event-stream`, the same Bearer authentication, Host and Origin checks, a `: ready` comment first) or, while no stream is open, wait in a queue of at most 500 messages per subscriber until one opens. Subscriptions and queues are in memory and end with the process or with a `DELETE /mcp` of their `Mcp-Session-Id`.

Every tool call:

1. takes the arguments as the server parsed them from the body, not the SDK's validated copy (whose record schema drops
   members such as `__proto__`), and parses them with the tool's zod schema; a failure is a protocol error
   `SUBMISSION_SCHEMA_VIOLATION`, one per issue (at most 20) with the RFC 6901 pointer of the argument (an unknown key
   points at the key), the value received, the values allowed and a fix, in the tool's empty shape (D05 R[3]). What a rule allows is told in the words
   the contracts give it. A value that has to have one of several forms is told the forms, and a bare text that one of them takes also how to write it;
   where the value was meant as one of them, what is wrong inside it is told at its place. **Except `submit_result`**, whose arguments
   go to `RunsService.submitResult` exactly as received (see Deviations); the call log digests the same object;
2. runs the server's own semantics or the service, with `CallContext { traceId, sessionId }` plus `adminNote(reason)`;
3. adds the trace id and validates the answer against the tool's output schema; an answer that does not conform is never
   sent: the caller gets JSON-RPC error -32603 (with the trace id) and the reason goes to the admin note.
   A thrown error with a registered protocol `code` becomes that error answer (its message and fix); a thrown
   `SOURCE_UNAVAILABLE` is answered neutrally and its message goes to the admin note; anything else is -32603;
4. puts the answer into the language of its reader (`for-model.ts`; the owner's decision of 2026-12-25: what a tool says is English, what only
   people read is Chinese). Records, thrown errors, the console, the command line and the log keep their Chinese; the English stands beside it,
   in `english` of an object (one text for each field it stands beside) or in `data.english` of a claim's statement, and `forModel` puts it in the
   place of the Chinese, once, for every tool. An error of a registered code that carries no English is told by the English of its code
   (`PROTOCOL_CODES`, `CORE_VIOLATION_CODES`), with its own words as a quotation. What an author, a parser or a caller wrote, and what an older
   record says, is not translated: a sentence that holds it quotes it (`said`). A text that only a tool says is written in English alone;
5. returns `structuredContent` (the validated answer), `isError = (call_result === 'error')` (the envelope makes this
   exactly "protocol error or a receipt that is not accepted"; unknown never is), and two content blocks: the text of the answer
   (`toolText`, D05 R[0], display rule 11) and the answer as JSON below `Machine-readable answer` (`modelReferencesText`). A client that gives its model the
   text gives it both blocks, so a long text that the first one has word for word is left out of the second, and `texts_above` names the fields it was left
   out of; the answer of `submit_result` stands whole there, because the tools of the packs read it from that block. No text is cut to a length
   (decisions 157 and 158): Circle keeps a result over 80,000 characters in a file and gives the model its path and start. A text that cannot be
   laid out (a defect, for example a production result the engine handed over without its partitions) never costs a valid answer: the call gets
   `FALLBACK_TEXT` and the reason goes to the admin note. What the texts say:
   - an error: its category in the words of its code, what is wrong, its place (the JSON Pointer), what is missing, the values allowed (at
     most 20 written out), then `Next:` with the step the refusal names; errors with the same step share it. An administrator gets the step he can
     take himself (`admin-fixes.ts`), whose commands come from the registry. `refusal-escalate.ts` gives a repeat of the same error within an hour its
     count, an example of the right form (none for the content of a file) and what ends the repeats. A running Hub adds none of this: the call log
     keeps no place of an error, so its `countRecentErrors` answers 0 to every question that names one;
   - `submit_result`: the receipt with the counts of the partitions and of the items without a conclusion; then one line for each item: its id, case number
     and title, its partition, and each requirement that failed, has no conclusion or has a finding that does not block, with what its claims say after the
     place they are about. Unknown is told as unknown, a judgement of a model as one that nobody has confirmed. Then the claims that belong to no
     item, what was stored, the notes on the run on the devices (which sentence a note gets is decided by its fields, never by its words) and the errors;
   - `start_run`: the run, its build, what the version it locked lacks, then the items to check with their summaries or, for a production run, the lines of its
     result; the sources read in part or not at all, proposed changes of requirements, and what the devices showed;
   - `get_nodes`: a source as it is, a stored result as above, nodes with their entries, grounds and contributions, the sources the reader added to
     the version, search hits as leads, memory, the state of a call; what follows a page is named by `next`;
   - `list_task_packs`: how many workflows and skills the account can use and how many are not assigned, or how many were found where one `pack_id` or
     another kind than workflows was asked for; every pack once, with its inputs and parameters when its details are on this page; `upload_file` and
     `resolve_reference` in one or a few lines.

   The **text context** the server passes (`TextContext` of `text.ts`): the items of the run; for `get_nodes` with a reference the caller's
   `cursor`; for `start_run`, from `ServerDeps.runsDetail.startRunDetailed`, `record: rec:<run record>`, `production` (the whole result, only when it
   is the one the answer's `result` names), `unavailable` and `gaps`; for `submit_result` `record: rec:<validation result>`, looked up with
   `runsDetail.getResult` by the result's run and submission digest. A missing or failed lookup is retried once; each miss records a private
   `defect.result_lookup_miss metric=1` event. Exhaustion preserves the receipt and result, adds a structured SOURCE_RETRYABLE diagnostic with the next
   retry time, and never charges a repair round. Without `runsDetail` start_run uses `RunsService.startRun`.

Trace id: the trace-id of a valid W3C `traceparent` (version 00 exactly four fields, not `ff`, no all-zero ids), else a
new random one per request. Session id: the `Circle-Session-Id` header, kept when it is 1-200 printable ASCII
characters, else `sha256:<hex>` (the call log's rule, so runs and call-log lines agree). Minimal return: a request
whose `Prefer` header asks for `return=minimal` (RFC 7240; of a preference given more than once the first counts) gets an
accepted `submit_result` answer with `item_statuses` in the place of `result` (decision 251): the status of each
requirement of each item and the statements that were not judged correct, up to eight a requirement. The text is laid out
from the whole result first and the record written is the same; a result the statuses cannot be taken from, or a minimal
answer that fails the output schema, is sent whole with an admin note. Only a program asks for a minimal return, so with it every tool keeps
both languages in `structuredContent` and in the JSON block: what was stored or thrown in Chinese, which the program shows to people, and its `english`.

Semantics owned by the server:

- `list_task_packs`: `WorkflowStore.summaries(user, pack?)` filtered by `kind`. With an exact `pack_id` the entries of that id are made alone, and they are the very ones that the whole list has; an id that lists nothing is refused with its cause (`packRefusal`). The optional zero-based `offset` continues the same filtered list, and no list is cut for its length (decision 170). The list is live, so an assignment or publication change between pages can change positions. No list opens a file of a skill: the decisions in records say which version is installed or in use and who may use it (`PackRegistry.installedVersions`, `usable`), and the files are checked where the skill is used. `member_capabilities` tells of every pack the account may use, whatever was asked for: a call with `pack_id` takes the names of the others from `names`, and the workflows that are not assigned are counted by their ids (`unassignedWorkflows`). With the optional `booking: {run, workflow}` the answer also carries `booking_documents` (`DispatchView.bookingDocuments`, answered by `ExecutorRegistry.bookingDocuments`): for each distinct configuration of the enabled executors whose resources the caller's own booking still holds, the named documents they declare for that team workflow, and the booking's own manifest. A workflow the caller cannot use, a run that does not exist, a run of another account and a booking that holds no live lease each get their own refusal; the rows come from the executor registrations and the lease table, never from the caller's word (`hub/dispatch/README.md`).
- `upload_file`: `file_path` is base64, decoded strictly (canonical padding; a second spelling of the same bytes is
  refused). A client that sends files puts the content in the place of the path (Circle finds the field by its `contentEncoding`); a path that any
  other client sends is refused, and named as a path where its form shows it. The cap is `min(limits.maxUploadBytes, MAX_UPLOAD_BYTES)`, checked before decoding; the media type is the
  argument's (validated like records), else by the file name's extension, else sniffed (JSON, HTML, XML, UTF-8 text,
  else `application/octet-stream`); `Artifacts.ingest` with origin `upload {session}`, author the caller, provenance
  `declared` by default or `client_captured` when the optional `provenance_type` explicitly says so (K03 R[7]); other
  provenance values are refused. This client declaration does not prove that model code never handled the bytes, and
  operation records stay declaration grade. Visibility is `{readers: [caller], admins: true, packs: [], shareable: true}`
  (B02 R[3]). A credential hit is a
  not-accepted answer `CREDENTIAL_IN_UPLOAD` (records' message with line and column, never the matched text) with the
  digest and size and no reference. An accepted answer has `src:<sha256>`, sha256, size, media type and, when a core
  parser recognises the bytes, `structure: {parser, summary}` (counts and shape only).
- `get_nodes`: with `run`, the run root from `RunsService.getRun` (absent or forbidden: neutral); with `root` (overrides
  the run's), `KnowledgePort.getNodes` (paths default `/`, depth 1; paging, the service's own cursor and coverage from the
  service); with `reference` (not combined with root, paths or depth; an optional `run` must be visible and scopes the
  reader), `resolveReference` of hub/refs with a `SourceReader` on `Artifacts.source(..., {consumer: 'function'})`, the
  `KnowledgePort.treeReader()` and a `RecordReader` with visibility, as consumer `model`: text only for
  `model_readable`, structure only for `function_bytes_only`, the note `含凭据，原文不可读` for `retain_only` (the reader
  gives refs `bytes: null` for a withheld source, and refs answers it without evaluating the selector). A `cursor` beside
  a reference is a page of its text (`pageCursor` of `text.ts`, bound to the canonical reference the content names): once
  the reference resolves, a cursor made for another reference, or a text that is not a page cursor, is
  `SUBMISSION_SCHEMA_VIOLATION` at `/cursor`; a reference that does not resolve keeps its own answer (absent and forbidden
  stay alike whatever the cursor). An empty `cursor` is no cursor, for a reference as for a subtree (hub/knowledge reads
  `''` so). A position past the content, or an offset between the two halves of a surrogate pair (the server's own cursors
  never split a character), is no page position: the first page is shown and the text says so. An empty partition or item
  list (every item accepted leaves three partitions empty) reads as its head, `条目 0 个`.
  Neither run, root nor reference is a schema violation.
- `get_nodes {call_query: {start_run: <original arguments>}}` or `{call_query: {get_nodes: <original arguments>}}`
  checks the authenticated caller's current-process calls and recent completion logs without reissuing the call. Only an
  argument digest, trace and start time are held while the call runs; the last 500 log lines and at most 20 matching
  entries are shown, with truncation disclosed. When known, `call_query.trace` narrows the candidates. Matching arguments
  alone do not prove which of several calls timed out; an absent entry also does not prove a failure or that the request
  never arrived. A completed visible start names its run and production-result records for `get_nodes` to read under
  current permissions. A future successful `get_nodes` response can be retained in memory for at most 10 minutes within
  a 64 MiB budget. With a unique trace, the caller may retrieve that historical snapshot only after the current source
  and dynamic-record visibility checks succeed. A tree check is limited to 512 source captures and 100 each of included
  contributions and feeding records; unsupported or unverifiable cases stay unknown with a re-read exit. A `rec:` read
  of a feeding record is recovered only while that record is still valid and its current state equals the saved
  `structure.feeding_state`; after a retraction or a revised original it stays unknown, like a tree page. Original
  responses lost before this feature, expired or evicted entries, and process restarts cannot be recovered from the cache.
  Restart also loses the in-flight index; the durable call log remains. The recovered text is labeled as the original
  call's snapshot and may differ from current knowledge.
- `start_run`: `ServerDeps.runsDetail.startRunDetailed` when the assembly gives it (the answer, the run record digest, the
  production result, the evidence gaps for the text), else `RunsService.startRun`.
- `resolve_reference`, `submit_result`: `RunsService`; a `submit_result` answer that carries a result also gets its stored
  record from `runsDetail.getResult`.

For readers without established permission, credential echoes (`SOURCE_CREDENTIAL`, B02 R[6]), and invalid reader accounts, absent and forbidden give the same `SOURCE_UNAVAILABLE` ("对你不可用") shape; tests compare it byte for byte apart from the trace. Disclosed shared business-system login/credential `SOURCE_UNAVAILABLE` refusals retain their non-sensitive business-system identity and Hub-administrator credential recovery guidance instead of the masked "对你不可用" sentence. Authorized bad cursors, missing locked roots, retry exhaustion and integrity faults have explicit corrections. Connector absence is a determined SOURCE_ABSENT observation, rather than this neutral answer.

**Record visibility by reference (R02).** Records decides `source_artifact` records for everyone, admins included
(`Artifacts.canRead`: a read with a person's own credential, `visibility.admins: false`, is theirs alone, B02 R[3]). A
knowledge-contribution record passes product and original-source read checks before any administrator branch. All
other claims are ordinary admin-only records; the Hub has no private candidate layer. Admins read remaining records. A user reads the `run`, `submission`,
`validation_result` and `action` records of a run `RunsService.getRun` lets them read (the run kinds of the runs engine);
the run is the body's `run`, or for a submission runs kept as JSON text because its arguments were not canonical JSON,
`received.run`. Nothing else (never `call_log`, `authorization` or other claims).

## Call log (B08)

One line per JSON-RPC request of an authenticated caller (`initialize`, `tools/list`, `tools/call` under the tool name,
`ping`, unknown methods), written through `CallLog.append` after the answer is ready and before it is sent: user, trace,
session, tool, run (the `run` argument when it is a run id, or the run `start_run` answered), the digest and size of the
arguments (computed by records; the content is never stored), call result, receipt, the first error code, duration and the
admin note (the real reason behind a neutral answer, an output-schema violation or an internal error). Every refusal at
the transport after authentication is one line with `call_result: transport_failure` and the reason in the admin note:
a method other than POST and GET (405), a media type other than JSON (415), a body over the cap (413), over the body
budget (503), not complete (aborted), not UTF-8, not JSON, a JSON value the transport refuses (400, also when it holds no
request), a transport refusal of a request (406, a protocol version); a refused batch gives one line per request in it
(at most 100, the rest share a line), under each request's tool. Not logged: a GET (the streamable HTTP client's probe for
the optional server stream, answered 405 as the specification prescribes for every session), notifications (202),
unauthenticated requests and Host/Origin refusals (no account to attribute; loopback only). Every admin note is clipped to
what records accepts (no NUL, no lone surrogate, cut between code points); should records still refuse a note, the line
is written once more without it and the operator's log says so. A call-log write that fails is reported to the operator's
log and does not change the answer. For failed tool calls the administrator reasons carry a schema-redacted argument
preview and each returned error's code and optional path (B08 F[7], see Deviations). `serve` calls
`CallLog.repairFiles` for the last three days at start.

## Traces (B08, decision 146)

`createApp`'s handler runs every request as a trace of [hub/telemetry](../telemetry/README.md), the last-resort 500 included;
`serve` starts the telemetry and closes it on a clean stop, and `main` traces CLI commands. The root of an MCP call has the
trace id and span id of its call log line. `traceparent` comes from the header, else from `params._meta.traceparent` of the
request. Client name and version on the rows are what `initialize` declared (`declared-clients.ts`). Telemetry never
changes an answer: a failed write costs only rows.

## Console

Decision 130, second round item 1: member status uses R01's generated `account_status` (enabled/disabled), including the Team
page and CLI account listings. In-use only describes an occupied runtime environment. Model 15 stays the revision.

Decision 130's remaining-page pass moves reading guidance on task details, neutral pages, operation results, forms,
background jobs and authorization to heading/label hover hints. Breadcrumbs, measured times, counts, commands, one-time
values, permission consequences and missing-evidence facts remain visible. Background jobs display the generated action
result: an outstanding result is unknown, rather than success or failure.

Decision 130 makes username/password the ordinary sign-in for administrators and members. Only administrators create
accounts; `user create` generates an initial password shown once and requires a first-login change. Only administrators
rename accounts (`circle-hub user rename <user> <new name>`, command line only: the team page's member entries are fixed
commands without a text field); the old name stops signing in at once, tokens and records keep the account's id. Team manages
resets; members change their own password there. Passwords travel through forms or stdin, never command arguments or logs.
Five failed attempts per account and 50 per peer in 15 minutes are bounded in process memory, including unknown accounts;
a restart clears these counters. Successful logins clear that account and peer. Two expensive derivations run at most.
The existing administrator token remains a backup; members cannot use a Circle token to sign in to the console.
Password-created sessions have independent, hidden, 12-hour credentials. Password reset ends browser sessions while
Circle tokens stay bound to their member account. Existing members without a password require an administrator reset
before console login. First-use restrictions also guard API reads/writes, live streams and authorization confirmations.


Decision 131 supersedes decision 130's personal/team knowledge draft (`docs/design/personal-team-knowledge.md`, retained
as a research record). Personal knowledge will live in both Circle and Hub with two-way sync and multiple clients; the
individual chooses the mode, sets personal-space permissions and may share with administrators or others. Shared
submissions require no review. The owner accepted all fourteen design recommendations; the implementation basis is
`docs/design/knowledge-workflows.md`. Decision 132 implements its first stage: 工作流 contains workflows with acceptance
and 通用技能 without acceptance; 产品知识来源 is under Knowledge and 业务系统接入 under Connections. The other stages
(personal/team spaces, authorization, sharing, search and two-way synchronization) remain future work; this rename changes
neither their models nor business code. Existing format skills remain globally installed parser providers, rather than
the future per-account synchronized skill storage. `docs/design/console-navigation.md` records the current navigation.

Decision 130 shows Circle connections as devices: the registered OAuth client name, or a direct token's label, the member,
last use and disconnect action. Team, Connections and member Settings omit token identifiers from their tables; exact
identifiers remain inside disconnect command dialogs only.

Decision 130 adds Team before Settings. Administrators manage member details, publish rights, workflow assignments and
Circle connections there using the existing commands. Members see only their own account. Settings retains system
secrets and Hub state; member Settings still contains My Circle. See `docs/design/console-navigation.md` for navigation.
Administrators also have 运行状况 (`/console/health`, decisions 146 and 147): `serve` gives that page a connection of its own for
its reads; `console/README.md` says what it may cost.

Decision 130 keeps schedules and bots outside the pack page. Neither gains a placeholder, route or navigation entry here;
their future management belongs on separate pages with separate navigation entries.

Decision 130 groups knowledge intake by personal and team visibility, with the share/verification boundary between two
columns. Runtime explanations are hover hints. This diagram grants no new read rights; source archiving stays planned.

Decision 130 hides product browsing and version comparison until a readable product line exists. Comparison selects
produced versions of that product instead of asking for digests; import keeps its name and explains its scope on hover.

Decision 130 places knowledge intake pending items on the knowledge page. Empty queues are hidden and the same
principal-scoped feeding query remains the source; the tasks page no longer reads it.

Decision 130 combines pending and overdue requests in one shared list on the task and task-detail pages. It deduplicates
record identities, resolves member names, puts overdue requests first and hides an empty list. Labels use B07's generated
display axis; requests and their answer rules are unchanged.

Owner decision 130 (2026-11-02), walkthrough item 4: an empty, unfiltered task page hides the pack/result filters and
zero-page counts. An active filter remains visible even when empty. Nonempty lists keep factual page/filter counts;
the ordering explanation is a title hint. The walkthrough task page records each scoped check.

Server-rendered HTML uses only fixed same-origin assets under `/console/assets/<sha256>.css|js`. The in-memory
allowlist serves exact UTF-8 bytes without authentication, session activity or database reads, with SRI, ETag, nosniff,
GET/HEAD and one-year immutable caching; unknown paths and query variants are not files. Pages allow `style-src 'self'`
and a fresh 144-bit response nonce on the fixed external theme/interactions and live tags, plus the tiny inline
pre-paint bootstrap hash. External scripts keep SRI; authorization does not depend on external CSP hash-source support,
with `default-src 'none'`, no unsafe-inline/eval, `connect-src 'self'`, `img-src 'self'`, `form-action 'self'`,
`frame-ancestors 'none'` and `base-uri 'none'`. Login, setup, authorization and error pages share the stylesheet/bootstrap;
only live pages load the live module. The bootstrap restores storage with system fallback before styles can paint.
The console icon remains byte-identical at `/console/favicon.svg`, with its fixed embedded style allowed by hash.
The mark uses token-colored inline SVG. Scripts-off pages keep the system theme and normal links/forms.
Every dynamic value goes through an escaping template (element text or double-quoted attributes only; links are fixed
paths with encoded query parameters).

The pages follow the design canvas (version 25) and the owner's choices in the simplification proposal of 2026-10-31
(decision 124 in `docs/hub-r4-progress.md`):

- **Eight places** in a side navigation: 总览 `/console/overview` (the home `/console` and a sign-in lead to), 任务
  `/console/runs`, 知识库 `/console/knowledge`, 任务包 `/console/packs`, 连接 `/console/connections`, 记录
  `/console/records`, 团队 `/console/team`, 设置 `/console/settings`; the account and the sign-out button below them.
- **Interface terms** (display rule 20): every vocabulary value is shown by `uiLabelOf`, its `ui` term where the model
  gives one (引用校验 for the static layer, 无结论 for inconc, 派发结果未确认 for quarantined, …), so the console
  never shows the model's internal words; the text models read keeps `labelOf` (`claims.ts` and the counts of `text.ts`
  take the labels as a parameter, `MODEL_LABELS` by default, `INTERFACE_LABELS` on the console). A task's phase and
  disposition (`run_phase`, `delivery_disposition`) are read from the statistics projection and the authoritative result in
  `console/status.ts`; an unconfirmed or unknown verdict keeps an accepted task from `通过`.
- **The task page** (`/console/runs/<run>`) puts the head and the execution process above the run's full record: the
  call-log lines of the run (each bar the Hub's time on one call; the gap before a submission is Circle's time, which the
  Hub does not observe), the Hub's checks of the authoritative result per requirement, the requests with their audience,
  due time and whether they are answered, the dispatch jobs (administrators, through the optional `ServerDeps.dispatch`
  view the assembly wires from the executor registry and `readRunJobs`) and the result. Times the Hub did not record are
  not drawn. The list filters by task result and keeps the request and feeding sections.
- **Style**: `console/style.ts` is the canvas's `hub.css` with the dark theme and reduced motion following the system;
  the markup uses classes only (a `style` attribute would be refused by the CSP) and charts are SVG whose geometry is in
  attributes. The command dialogs open on their fragment (`:target`) without a script.
- **The read-only JSON interface** `/console/api/…` (`console/api.ts`, owner's choice of 2026-11-01 to build the read part
  of the interface doc first): `me`, `overview?days=7|14|30`, `tasks[?pack&result&cursor]`, `tasks/<run>` (the waterfall's
  steps, the requests and the calls), `knowledge/lines`, `knowledge/nodes?root&path&cursor`, `knowledge/diff?from&to`,
  `knowledge/imports[/<job>]`, `packs`, `packs/<id>`, `systems`, `system-packs`, `environments`, `circles`, `records[?…]`,
  `members`, `members/<id>`, `secrets`, `hub`. The pages' session and visibility, built from the same helpers; GET or HEAD only (405
  otherwise); 401 in JSON without a session (no redirect); absent and forbidden alike 404 `SOURCE_UNAVAILABLE`; an error is
  `{code, message, fix}` with `code` null where no code is registered (not signed in, a bad parameter); codes come with their
  interface terms (`*_label`); token values and credential contents never appear.
- **The write interfaces** (`console/api-write.ts`, decision 125): `POST /console/api/members`, `/systems`,
  `/knowledge/imports` (202, a background job read at `knowledge/imports/<job>`), `/packs/stage` (multipart, the zip in
  field `archive`) and `/packs/stage/<id>/publish|discard` run the very commands of the forms, built by the same builders
  of `manage.ts`, through the command bridge as the signed-in administrator; `/commands` (`{operation, object}`) answers
  the command of a dialog for an object that exists and runs nothing. A write needs an administrator's session, this
  console's Origin (required: every browser sends it on a POST), the session's CSRF token in `X-CSRF-Token` (`/me` gives it)
  and a JSON object of strings and booleans; a member gets the neutral 404 before any body is read, an upload included; 400 for a refused parameter or exit code 2, 409 for exit code 1 (with what the
  command said), 503 without a command bridge, the neutral 404 for members and unknown objects. Adding a member answers the
  initial password (and the token, when one was asked for) once, with the Circle entry.
- **Search** (`console/search.ts`, decision 126): `GET /console/api/search?q=` and the page `/console/search?q=`, reached
  from the sidebar's 搜索 box on every signed-in page. Each kind is searched only within what the reader may see:
  - tasks: run id, pack, title, product, version, build and runner, among the reader's latest 300 runs;
  - packs: id or title in the reader's catalog;
  - knowledge: readable product lines with their builds and version lines, and a tree path (a query starting with `/`) in
    the current roots, at most 20 lines and 20 roots;
  - records: call-log lines the reader may see, matched exactly by run id, tool name or label, or (administrators) a member,
    otherwise among the latest 300;
  - members: administrators only.

  The query keeps 100 characters and each kind at most 10 hits; `partial.{tasks,knowledge,records}` says when a bound
  stopped a scan, and the page says it in words. It is no full-text index: an older item may be missed, never silently.
- **A knowledge node's detail** (`console/citations.ts`): `GET /console/api/knowledge/node?root&path` answers the node's
  position, digest, children and entries with their provenance (the tree reader's grounds, at most 20 per entry for 50
  entries; the source text behind them is not resolved) and `citations`. Those are the accepted submissions of the last 30
  days citing the node in this root, or any of its entries from any root (hub/runs indexes them, see its README), with a
  count per entry, capped at 10,000. They are exact (`complete`) once the runs engine's backfill has indexed the older
  submissions (decision 127), or when the window starts after `indexed_since`, the oldest submission indexed as it was
  stored; otherwise they are a lower bound, and the page says from when it counts. The knowledge tree page shows
  被引用 for the node and 出处 and 近 30 天被引用 for its entries.
- **The connection attempt** (decision 126): `POST /console/api/systems/test`, a write interface for administrators, and the
  尝试连接 button on `/console/operations/system` (action `system-test`). They run the trial of hub/connectors (its README
  says what the trial does and never does) with the typed system pack, origins, environment and credential contents. The
  answer is `{report: {system_pack, environment, auth: {kind, sent, ok, reason, code, message, ms}, routes: [{route, role,
  method, path, tried, reason, ok, status, code, message, ms, bytes}], started_at, ended_at, saved: false}}`; 400 for a
  form error, RESOURCE_INVALID, PACK_UNAVAILABLE or PROFILE_INVALID; 503 without the port (`ServerDeps.systems`, wired by
  the assembly); the neutral 404 for members. The form comes back with the secret names, never their contents.
  Decision 128 records each completed trial as a `trial-report@1` action (`trial`, B05): actor, times, pack/version,
  environment, login and route outcomes only, without addresses, credential contents or source text. `saved: false`
  means no resource configuration or credential content was saved. A failed audit write is logged by connectors and
  does not change the report or repeat a request. The records page lists trial actions for administrators only, with the
  generated action label, member/time filters and its own pagination; tool/run filters select the MCP call log alone.
  Decision 128 adds `POST /console/api/systems/test/forget`, with the same form fields, administrator session, Origin and
  CSRF checks as the trial, returning only `{found, cleared}`. The blocked-login result offers 清除这组凭据的失败记录
  (`system-test-forget`); credential contents must be re-entered, and are never returned. Clearing uses the running
  connectors instance so its memory and vault agree, preserves other stops, sends no login and never retries. A failed
  clear returns 503 without private storage details; a newer concurrent failure stays stopped. There is no CLI command.
- **Runtime environments' state** (decision 126; vocabulary axis `environment_state` of D07): `GET
  /console/api/environments` gives each executor its derived `status` (`available`, `in_use`, `frozen`, `deactivated`,
  `unknown`) with `status_label` and `status_detail` (why, line by line), beside the facts it comes from (`state`, from
  hub/dispatch's `environment`, null when not read): `deactivated` when the registration is disabled; `unknown` when the
  occupancy could not be read; `frozen` when a job holding the physical target waits for the disposition of an
  unconfirmed result, or a job left the environment unrestored (an open bed hold); `in_use` when a job holds the target;
  `available` otherwise. Jobs still in flight and jobs a crash left behind are both `in_use`: the records cannot tell them
  apart. The connections page shows the status with its reasons, the executor version the executor reported of itself in
  the newest kept MCP initialize (not verified; 未上报 when it reported none, 未知 when not found) and the latest dispatch
  with its outcome; two dialogs give `circle-hub bed hold clear <executor> --reason=…` (确认已恢复) and `circle-hub job
  status <job>` (处置派发结果). The task page's dispatch step names the environment and its current status; a job waiting
  for its result with no disposition request open reads 等待派发结果中，不可重发.
  Decision 128 adds `calls_24h: {executor, since, until, calls, results, results_label, median_ms, slowest_ms, last_at,
  partial} | null` to each environment. The assembly reads hub/dispatch's existing timed exchange records; null is
  unreadable, not zero. The connections page adds 响应时间 (median and slowest), or 近 24 小时无调用 when complete and
  empty. A capped scan says 至少 for the count and the durations cover the scanned calls only. No new measurement request
  or record is made, and duplicate read/transport records of one exchange count once.
- **Backups and the database** (decision 126): `GET /console/api/hub` adds `backups: {count, latest_at} | null` (the
  complete backups under the data root that `circle-hub backup` wrote, through hub/platform's `listBackups`, the newest by
  its manifest's `created_at`; a partial one does not count) and `database_bytes: number | null` (the records store's
  `databaseSize`, PostgreSQL's `pg_database_size`); null is unreadable, never none. The settings page's Hub state and the
  overview's health row show them.
- **Reads of the last day**: each system in `GET /console/api/systems` carries `reads_24h: {since, until, reads,
  results, results_label, median_ms, slowest_ms, last_at, partial} | null`, from hub/connectors' read manifests. The
  connections page (column 近 24 小时读取) and the overview's systems card show it, naming the window; `partial` reads
  “至少 N 次”, and null 暂不可用.
- **Live updates** (`console/live.ts`, decision 125; owner-confirmed item 7: no build step, so the script is an inline
  JavaScript module allowed by its response nonce and pinned by SRI): `GET /console/api/stream[?events=a,b]` is a server-sent event stream on the
  pages' session (401 in JSON without one, 400 for an unknown event name; `retry: 5000`; a heartbeat every 25 s that
  re-authenticates the session's token, so a revoked token, a disabled account or a closed session ends the stream; at
  most 4 streams per session and 200 in all, the excess 429; `close()` ends every stream before the app drains its
  requests). Events carry ids only and reach only an account that may see the object: `task.updated {run}` and
  `request.updated {run, request}` (the run's owner, administrators and those it is shared with), `pack.published {pack,
  version}`, `knowledge.published {product, line}` (readable lines), `system.added {system}` (held 6 s, past the resource
  catalog's cache), `member.connected {user}` (a token used for the first time; administrators and that member) and
  `import.progress {job}` (administrators). One poller reads the records and call logs every 2 s while a stream is open,
  so commands of other processes are seen too. The state the records hold of a business system or a runtime environment
  is its configuration: a later `resource_config` decision on a system (enabled, disabled, changed) is `system.status
  {system}`, held 6 s like `system.added`, and any decision on an executor (`executor.<id>`) is `environment.status
  {environment}`, both for administrators. A read of a business system that ended (its read manifest, decision 127) is
  `system.status {system}` too, since its reads and times of the last day changed; the held events of one system are
  sent once. Occupancy and freezing come from the dispatch journal: a record that can change
  them (a reservation, an intent, an end, a request left uncertain or answered, a disposition, a bed hold opened or
  cleared, an unknown outcome) is `environment.status` for the executor its job reserved (the last 2,000 jobs are kept in
  mind). An explicitly timed executor response changes its call statistics and sends `environment.status` too (decision
  128), resolved through the job's reservation. Events of one environment are held for 6 s and sent once during that period.
  A live module carries `data-live="<events>"` and a stable id; on an
  event the script fetches its own page (`circle-hub-refresh: live`, which does not count as session activity, so an
  unattended page still reaches the idle limit) and swaps those modules, keeping the scroll position and leaving a module
  alone while it holds an open dialog or a focused field; when the stream breaks the page says 连接中断 with the time of
  its data, keeps it, and polls every 15 s until the stream is back.
- **The neutral page** says “该内容不存在或无权查看” on the console (the MCP tools keep their own neutral text), the same
  words whatever the path, with one sentence of next step (go back to the overview or the list, ask the content's owner or an
  administrator) that does not tell absent from forbidden. A session that ended (revoked token, disabled account, expiry) returns to the login page with
  a two-minute `circle_hub_ended` cookie scoped to `/console/login`, so the page says the sign-in ended, once.

- **The authorization page** (`/console/authorize/<request>`, `console/authorize.ts`, decision 125): the request the
  authorization endpoint accepted, for its 10 minutes, on the channel it was opened on, only for the browser holding the
  request's cookie (any other gets the 410 page that says the request does not exist). Without a console session the browser
  is sent to sign in and comes back (decision 212, which replaces owner-confirmed item 1 and the invitation codes); a
  signed-in browser confirms for its own account; the page always names the account, the client (its self-chosen name and id), the
  redirect URI and the resource, and says where the code goes when that is not a loopback address of this machine (a
  warning for an https host, which can then connect as the account; for a private-use scheme, the app that handles it
  here). The approval names the account the page showed and is refused when another
  one is signed in by then; a request is decided once, and a second submit (a double click) gets the same answer, so the
  browser never drops the redirect that carries the code. Its forms carry the request's own CSRF token and must
  come from this server's origin; the confirm page's CSP allows its form to lead to the redirect URI's origin
  (`form-action 'self' <origin>`). Approving issues the code and sends the
  browser to the redirect URI with `code`, `state` and `iss`; refusing sends `access_denied`. Back on the page, the browser
  sees that the request ended.
- **One-time login links** (decisions 125 and 130): retired with U5 — no production caller for
  `POST /console/api/login-links` or `/console/login/<code>`; both answer as absent.

- **Sign-in**: `GET /console/login` issues a one-time nonce (server-side, 15 minutes) in the form and in a cookie
  scoped to `/console/login`; `POST /console/login` (form encoding, at most 8 KiB, from this server's own origin) needs
  the nonce in both and a username and password. Every account, administrators included, signs in this way; the console
  never accepts a token (owner, 2026-11-02). The session cookie `circle_hub_session` is a random id,
  `Path=/console; HttpOnly; SameSite=Strict` (no `Secure`: plain HTTP on loopback); the token stays in server memory and
  every page re-authenticates it, so a revoked token or a disabled account ends the session at the next page. Sessions
  end after 2 hours idle or 12 hours. Password changes/resets revoke password sessions; Circle disconnects do not.
  `POST /console/password` changes the current account's password: when it is the account's own password the browser continues
  in a fresh session and the account's other console sessions end (密码已修改；该账户其他的控制台会话已失效), and when it is an
  initial password the change signs this browser out too and links to the sign-in with the page to return to (decision 212;
  `console-password.test.ts` covers both); `POST /console/password/reset` is administrator-only
  and returns a random initial password once. Both require the session CSRF token and own origin.
  `POST /console/settings/full-name` writes or clears the signed-in account's own full name (decision 225; `fullNameOf`
  decides, and a refused value is answered 400 with the limit and the length, or the reason) and
  `POST /console/settings/identity-unbind` removes the account's own external identities and
  `POST /console/settings/identity-code` binds the sender whose code (given by the chat bot) the account typed (decision 230); like
  `POST /console/settings/disconnect`, they require the session CSRF token and own origin and take no account from the form.
  `POST /console/logout` needs the session's CSRF token.
  `Origin: null` is never taken for this console's own origin (the pages' `same-origin` referrer policy makes a browser
  send the real one).
- **Pages**: runs (`RunsService.listRuns`, pack filter, paging); one run, the authoritative view (display rule 17):
  summary, version basis claims, sources, requirements, items, the delivery disposition list in the three groups of display rule 13
  (adopted: accepted; still to handle: rejected, quarantined, pending; requests for you to decide: none in milestone
  1), every disposition with its count (an empty one too), each item's two cells by the conjunction of hub/runs `itemCell`
  (V03 R[3], display rule 4: the strongest verdict and the counts of the non-pass values, an unknown never hidden), every
  (item, requirement, layer) verdict with code, tier, reason and attribution, `本层不适用` for an undeclared layer,
  `？` and its own colour for unknown verdicts (never ✓ or ✗, display rule 5), claims in `DISPLAY_ORDER`, cross-item
  claims apart, errors with fixes and rounds left, submissions with receipts and errors next to the submitted content
  as stored, marked `未经平台验证` (display rule 3; at most 256 Ki characters shown), locks, the run's call-log lines as
  the viewer may see them; knowledge (product lines with all their names, version lines with builds, aliases and roots,
  root compositions, a tree browser over `getNodes`, a version diff over `diffRoots`; a user sees the lines bound by a pack
  assigned to them, the server checks this before `builds` and `diffRoots`, which take no principal); packs
  (`PackCatalogPort`); admin (users, tokens without values, assignments and their decisions, resources with addresses,
  call logs with user/tool/run/time filters and admin notes; a member sees their own calls on `/console/records`). Non-admins
  get the neutral page for admin pages, and absent or forbidden runs and roots give the same 404.

- **Production results**: `/console/results` lists the visible runs whose requirements all accept fact producers,
  newest first, with `pack` and exact `build` filters. It retains the service's next cursor even when filtering leaves
  the page empty. A paginated scan is marked 部分; filtering a complete scan reports how many runs were examined and
  listed without a partial marker. A complete empty match says 没有符合筛选的生产运行; a partial empty page states its examined range;
  it never claims global absence from a partial scan (display rule 7). `/console/results/<run>` reads `getRun.production`, the start_run result whose submission is the run
  record digest, labelled 生产结果记录（start_run 计算）. Later accepted commentary cannot replace its record, counts or claims.
  The authoritative run page uses that same production result as its disposition list and displays the latest later accepted
  result separately as 模型评论（判断）; its counts are labelled 判断，未采用, with per-item judgment claims, the original model handling declarations and cross-item claims. Commentary never reuses the adopted/open/request group titles. The results page identifies that commentary record when present.
  If the production record is absent, both pages name the missing start_run result explicitly, distinguish any accepted
  commentary, show the run start time, and ask the reader to refresh the same page first: run storage may precede production-result storage. Only if the refreshed page still lacks the result does it suggest a new run with the same inputs and a new client_key; replaying the old key
  would return the old run. Neither page starts or repairs a run. It shows disposition counts via
  `countsLine`, coverage and cross-item claims, then one row per item (id, label, projection summary and each requirement's
  status, both layer verdicts and claims). An undeclared layer is labelled 本层不适用. Display rules 4 and 16 require
  both layers and the satisfaction reason even though the task brief requested static verdicts only. The table also
  preserves each item's disposition and its code or reason: V05 and display rule 6 require this additional column even
  though the task brief omitted it. `verdict` uses the generated `VERDICT` union and matches
  either layer; `offset` pages 500 filtered
  items at a time. Counts are computed before filtering or paging. Bookkeeping delivery is not an overall pass;
  unknown verdicts keep their own symbol and colour, with the stored claims' missing evidence and next actions shown
  as recorded. This page does not initiate work or generate missing content. The run link opens the authoritative view.
  Only the runner and admins can read results; a missing, hidden, malformed or non-production run gives the same neutral
  404. All existing authentication, Host/Origin checks, read-only methods, CSP and escaping apply unchanged.

- **Integrator probe**: `node scripts/real/console-page.ts --username <name> --password-file <file> --path <console path> [--url <Hub origin>]`
  signs in through the CSRF form, reads one page and signs out in a `finally` block. It only accepts a loopback HTTP
  origin and console paths, and follows no redirects. Output contains only status codes, CSP presence,
  script/external-address counts, table body row counts and the first 12 hex characters of the body hash. CSRF input
  values are replaced by a fixed marker for this hash, so independent sessions can compare the same page; other content
  remains covered. External-address counts parse HTML attributes by local name: href/src/srcset/imagesrcset/action/formaction/poster/data,
  ping/background/cite/manifest/icon, CSS url(), @import and image-set() image strings in styles, SVG presentation url() attributes, meta refresh targets (bare or URL= targets after a semicolon, comma or whitespace),
  and recursively parsed srcdoc and noscript content. Values with a scheme or protocol-relative address (including slash/backslash spellings) count. SVG set/animate targeting URL attributes also inspect to/from/by and each semicolon-separated values entry; numeric attributes remain plain values. This includes srcset
  and ping candidates. Displayed text, comments, CSS content/type strings and raw-text bodies such as textarea and script are not resource references. HTML and nested srcdoc are scanned with scripting both enabled and disabled; the larger resource count is reported, so noscript raw-text parsing cannot hide a reference. The CSP field reports header presence, as required by the task, and does not validate directive values. Page content,
  paths, tokens and raw exception messages are never printed. A non-200 page, absent CSP, a script other than the inline
  one its CSP allows by hash, or external addresses makes the command fail. Synthetic tests are in `console-results.test.ts` and `console-page.test.ts`; actual deployment
  and real-data checks belong to the integrator.

The refresh target reader follows the [HTML shared declarative refresh steps](https://html.spec.whatwg.org/multipage/semantics.html#shared-declarative-refresh-steps); image-set string handling follows [CSS Images Level 4](https://drafts.csswg.org/css-images-4/#image-set-notation). These are syntax scans only: the probe does not follow any discovered resource URL.

## Management in the console (decision 122)

Owner decision 122 (2026-10-31): administrators manage the Hub from the browser. Decision 124 keeps four of the operations
as console pages under `/console/operations/`: adding a member (`member-add`: `user create`, the
initial password shown once with this Hub's Circle entry for the standard authorization; and `token issue` as well for a client
without it), connecting a business system (`system-add`: live read-only verification of reachability and single-attempt login first, then `secret set` for typed credentials and `resource add`), publishing a task pack (`pack-stage`, then `pack-publish` or `pack-discard`, below) and importing knowledge
(`knowledge-sync`). Every
other operation (disabling a member, disconnecting a Circle, a spare login token, changing or withdrawing a credential,
switching a system or a product pack, use and maintenance of a pack, retiring a version, an environment, the stopping
platform commands) is a button that opens a dialog with its `circle-hub` command and the real ids, for the administrator's
Circle on the Hub's host (`console/commands.ts`). The actions of decision 122 stay as they were; `/console/admin` shows the
settings page, `/console/admin/calls` the records, and `/packs`, `/resources`, `/secrets` and `/knowledge` the task packs,
connections, settings and the import page. Every action is a POST form
to `/console/admin/do/<action>` (`console/manage.ts` `ACTIONS`): this server's own origin, the session's CSRF token and
an administrator's session, else 403 or the neutral 404. It runs the matching `circle-hub` command through the command
bridge (`command-bridge.ts`): the CLI's `main()` in this process with serve's own `CIRCLE_HUB_*` environment and the
session's token as `CIRCLE_HUB_TOKEN`, so the command acts as that administrator with the same checks, records and
messages as `CIRCLE_HUB_TOKEN="$T" circle-hub …`, and its output is the result page. Only `user`, `token`, `pack`,
`resource`, `secret` and `knowledge` are bridged; backup, restore, deploy, rollback and every other platform command
stop the server and stay on the command line. A positional from a form never starts with `-`, flag values go as
`--flag=value`, and a secret value reaches `secret set` through the command's `readSecret`, never argv or the
environment. A pack is uploaded as a zip (`console/upload.ts`: a multipart body read within the upload limit, then a
zip reader over node:zlib that inflates each entry within its declared size and checks its CRC-32, refusing traversal,
symlinks, ZIP64 and encryption) and unpacked into a private temporary directory. Publishing is two steps (owner-confirmed
item 5): `pack-stage` runs `pack publish <dir> --stage --dry-run` (every check of publish, nothing written) and keeps a
passing upload as a stage (`console/staging.ts`: in memory, 30 minutes, at most 10, removed on expiry, after publishing or
discarding, and when the app closes); its page lists every check and the difference from the pack's highest version not
withdrawn (files added, removed and modified by digest). `pack-publish` with the stage id runs `pack publish <dir>
--stage` if pack.json still has the digest that passed, and `pack-discard` drops the stage; only the administrator who
staged it may do either, and an unknown, expired or foreign stage id gets the neutral page. The private directory never
appears on a page.
Knowledge sync runs as a background job of this process (`JobStore`, the last 50, listed with their output; they end
with the process, their records stay). A token issued here is shown once on the result page.

An executor's registration on the connections page (open item of 2026-11-30: a session that met a registration without a
document name had no way to read the definition out, and the console's 更新 took a whole definition file). The pane of a
runtime environment (`/console/connections?environment=<executor>`) lists the input documents and the verification
function the executor is registered with (`ExecutorView.documents` and `warrant`, from `ExecutorRegistry.views`: literal in
every registration, so listed as registered; a view without them is shown as 未知), the form `executor-documents`
(`console/manage.ts`, `executorDocumentsForm`) and a download. The form runs `executor documents`: the lines of its first field
are the `<slot>=<document>` words, the lines of its second the `--remove` slots, and a line that would be read as an option,
one that is no `slot=document` and a form with nothing in it never reach the command. The download is
`GET /console/connections/definition?executor=<id>` (`console/executor-definition.ts`, administrators only, a member gets the
page that is not there; an id of another shape runs nothing): it runs `executor show <id> --json` through the bridge as the
signed-in administrator and answers its output as `application/json` with `content-disposition: attachment` and
`cache-control: no-store`; a command that failed answers its own result page, with no file. Nothing here runs a command of its own:
the page shows what the dispatch view reads, and every change is the command.

The first administrator: `circle-hub setup-code` (refused once an administrator exists) prints a one-time code and
keeps its SHA-256 in `<data dir>/config/setup-code.json` (0600, 24 hours). `/console/setup` takes the code, a username (pre-filled with `admin`, `DEFAULT_ADMIN_NAME` of
`hub/records/api.ts`, and editable) and an optional password
while no administrator exists (its own nonce cookie, own origin), creates the administrator with `bootstrapAdmin`,
removes the code and shows the administrator's access token once; that token only connects a Circle. No session is
opened: the administrator signs in with the username and password like every account. A generated initial password is
also shown once and requires a password change before any data page, management action or stream can be used. The sign-in
page links there while no administrator exists.

## CLI

`hub/server/cli.ts` exports `main(argv, overrides?): Promise<number>` and never runs on import (bin/circle-hub calls it
after `hub/config/guard.ts`). A retired `CIRCLE_SERVER_*` variable refuses every command (names only, never values).

```
circle-hub serve [--migrate-only] [--migrate]
circle-hub user create <name> [--role <permission_role>]              # no admin yet: bootstraps the first admin (--role admin; no name: admin), its token shown once
circle-hub user list | user disable <user> | user enable <user>
circle-hub user rename <user> <new name>                              # administrator: renames an account, records keep its id
circle-hub token issue <user> [--label <l>] [--raw] | token revoke <tok_…> | token list [<user>]
circle-hub logs export [--from <time>] [--to <time>] [--user <u>] [--tool <t>] [--run <r>] [--out <file>] [--as <account>]
circle-hub run list [--pack <id>] [--user <user>] [--state 受理|未受理|进行中] [--since <ISO time>] [--unknown] [--limit <N>] [--cursor <cursor>] [--json] [--as <admin>]
circle-hub health [--since <span or time>] [--json] [--as <admin>]
circle-hub crashes [--limit <N>] [--json] [--as <admin>]
circle-hub run show <run> [--json] [--as <account>]                   # the assembly module's assembleCommand
circle-hub setup-code                                                 # no admin yet: a one-time code for /console/setup, shown once
circle-hub trace list|show|top …                                      # administrators: traces, step trees and totals (hub/telemetry/README.md)
circle-hub component list [--json] [--as <admin>]                     # administrators: the hosted components, whether the running Hub serves them, what they say of themselves
circle-hub upgrade --to <dir> [--wait <seconds>] [--node <path>] [--dry-run]   # administrators: the upgrade of the instance as one command (below)
circle-hub <platform command>                                         # init, db, key, service, backup, restore, deploy, rollback, rehearse, status, tls
circle-hub pack|resource|secret|knowledge|init-admin|operator-token … # registered by the assembly module
circle-hub knowledge retract (--entry <记录摘要> | --run <运行> | --object <对象摘要>)… --reason <一行原因>
circle-hub executor show <executor> [--json]                          # administrators: the stored definition of an executor
circle-hub executor documents <executor> [<slot>=<document> …] [--remove=<slot> …]   # only /input_documents of that definition
circle-hub executor warrant <executor> <function>@<version>            # only /proof/warrant_id of that definition
```

`executor show`, `documents` and `warrant` (`cli-executor-definition.ts`, open item of 2026-11-30) are for the administrator who has no
definition file. `show` prints the source definition the registry stores, never the definition it resolves to: a credential is the
reference to a named secret (`${secret:NAME}`) and an ordinary variable stays `${var:NAME}`, and `ExecutorRegistry.readSource`
refuses to read a definition that holds anything that looks like a credential, so no value of a secret is printed (without
`--json` it prints what a repair looks at, with it the whole JSON, line by line, passed through `jsonSafe`; it needs no vault
key). `documents` and `warrant` change one field and nothing else: `ExecutorRegistry.amend` gives the change the source in force,
checks and writes the result as `update` does (the document slots against the workflow version the verification function names,
the references, the credentials), and holds the write to the definition the change was made on, so that a change made
meanwhile (a publication moving the verification function) is refused and never taken back. A change that changes nothing
writes nothing. A slot is checked against the workflow version the executor's verification function names, and a newer version
replaces the one it names on its publication: the function is moved first (`warrant`), then the documents (`documents`);
`documents` says so when the version is gone, and so does the line a publication prints for an executor that lacks documents.

`knowledge retract` is an administrator command (the operator token, same as `knowledge sync`). It appends one `retraction@1` per target kind through `FeedingLayer.retract`. A retraction does not delete or rewrite the original record; the read side then shows the grounds as withdrawn. A target that already has a retraction record is not appended again. `--entry` takes a feeding record or any knowledge contribution record, including one grounded directly in tree entries. `--run` also lists, as entries of the same command, the contribution records the run's accepted results stored (`contributions.stored`), and prints how many it added; a run an older record retracted alone gets one entries record when the command is run again.

`circle-hub apply <definition.json>` (`cli-apply.ts`) creates the accounts of a deployment definition without a password, since the
definition holds none (decision 212 retired the invitation codes that used to let such an account in). For each account a run
created it prints one line (`账户 <name>（<id>）还没有密码，…`): the account cannot sign in to the console, so no client's
connection can be confirmed in the browser, until an administrator sets an initial password (`user password-reset <id>`) or issues
a token (`token issue <id>`, which the client connects with). An account that was there already, or a second run, prints nothing,
and the lines do not change the exit code.

Records commands open the records as the runtime role without migrating. **State-changing built-ins** (`user create`
once an admin exists, `user disable|enable|rename`, `token issue|revoke`) act as the enabled admin of the **operator token**,
exactly as the assembly's commands do (`operatorAdmin(ctx)` and `operatorAct(ctx)` of `cli-admin.ts`, loaded only when a
command needs them): `CIRCLE_HUB_TOKEN` for one command (`CIRCLE_HUB_TOKEN="$T" circle-hub …`), else the deployment's
operator token file (account `operator-token` under `<data root>/keys`, written by `init-admin`, `operator-token set` or `operator-token reissue`). No
token, an invalid one or a user's is refused before anything is read or written, with a fix that works without the
token: a lost or dead item is replaced by `operator-token reissue` (assembly README). `--as` is a usage error for them
(who acts is the token's account). Revocation is never refused (it is how a leaked token is stopped); when `token revoke`
or `user disable` cuts off the very token the command acted with, the command says so on stderr with the way back.
`health` and `crashes` read the diagnostic tables of hub/health, for administrators only, as `run list`: the current value and
the range of each resource over the window (`--since` takes `30m`, `6h`, `7d` or a time; default one hour), and the process
events, with what was running at an abnormal exit and the summary of its crash report.

`serve` gives hub/health a connection of its own and the app its `requests` and `sessions`. `request-entry.ts` opens every request's
entry in the in-flight log at the one HTTP entry; `mcp.ts` completes it with the caller, the trace and the tool, and reports the
sessions it issues.

**Read-only built-ins** that read as an account (`logs export`, `run show`) follow the assembly's listings
(`operatorViewer`): they read as the operator token's account when there is one (`--as` must then name it) and take it
out of the environment; without a token as `--as <name or id>`, or the only enabled admin. `run list` is also read-only,
but only an administrator may run it: a non-admin token is refused before any run is read. It lists stored runs through
the existing run and validation-result indexes (no new storage) and does not print submission bodies, quotes or
credentials. Each line is the run id, `pack@version`, the initiating user (the runner, or 未声明 when the run has none),
the start time, the verification state of the newest validation result (受理, 未受理, or 进行中 when there is no result),
terminal counts per requirement, and the unknown count. Those counts come from the newest accepted result; without one
they are 无 and 0. `--limit` defaults to 50 and stops at 500. Rows are newest first. When more rows match, the text ends
with the next-page cursor and `--json` returns it as `next`; the command does not drop the rest quietly. `--pack` is the
pack id (`@version` is ignored). `--user` is a name or id. `--since` is an ISO time on `started_at`. `--unknown` keeps
rows whose unknown count is at least 1. `--cursor` continues the same filters. `user list` and `token list`
show every account. A token is printed exactly once, when it is issued (or bootstrapped); `token issue --raw` prints the
token and a newline on stdout and nothing else there (the confirmation goes to stderr), so `TOKEN=$(circle-hub token issue
alice --raw)` captures it without it reaching a log; listings never show token values. `logs export` writes the viewer's
view as JSON Lines (an admin's: every call with its admin note; a user's: their own calls, records' rule) to stdout, or to a
new file with mode 0600 (never overwritten). `run show` builds its dependencies with the assembly module's
`assembleCommand` (no vault master key, no sandbox probe, its log lines on the CLI's stderr), never serve's `assemble`; a
module without it refuses with `AssemblyMissingError`. Stored text the built-ins print (item ids and labels from users'
documents, build and pack names, user names, token labels) passes `terminalSafe`, and their JSON (`run show --json`, `run list --json`, `logs
export`) `jsonSafe`, which writes the DEL, C1, line-separator and bidirectional characters JSON.stringify leaves raw as
`\u` escapes (the same JSON values). `registerCommand(command)` (or `registerCommands(register)` of the assembly module)
adds commands; built-in and platform names cannot be replaced. Exit codes: 0 ok, 1 failure, 2 usage (platform status
commands may give 3).

**`CIRCLE_HUB_TOKEN`.** CLI commands accept the name (`loadServerConfig(env, {command: true})`, hub/config's
`allowUnknown`), and the value is read only for the operator token. Platform commands get the name in `allowVariables`
and an environment without it: the token is taken out of the CLI's environment first, so neither the platform nor what
it starts (a deploy's git and npm, whose install scripts would see it) gets it. `serve` (with `--migrate-only` too)
**refuses** to start while the name is set, empty or not, with a message that names it and never its value. Refusing
rather than removing it: a server never acts as an admin, so a token in its environment can only be a shell export
leaking into a long-lived process; removing it silently would leave it exported for every other program that shell
starts, and a process started with it may keep the initial environment in its memory (unsetenv does not erase it). The
LaunchAgent's environment never has it.

`serve`: configuration through `loadConfig` (hub/config) with the platform's own names accepted and `CIRCLE_HUB_TOKEN`
refused; when the database is the platform's cluster (its socket directory is `<data dir>/run`) `ensureHubDatabase(env)`
starts it (never initialises it); the vault key provider is `hubKeyProvider(env)`; records open as the runtime role with
`migrate: false`; then `repairFiles`, `sweepOrphans()`, the assembly module's `assemble`, `listen()`. While serving, an `unhandledRejection` anywhere in the process
is reported to the operator's log instead of ending the process (defence in depth; the request path never leaves one);
the listener is removed when serving ends. Every line of serve's operator log (the app's and these) passes
`terminalSafe`, one line each: a line may quote what a caller sent, which must neither fake a log line nor steer the
terminal of an operator reading the log (the assembly's own lines are escaped in `CallNotes.log`). SIGTERM or SIGINT closes the app (requests in flight end, then the cut-off
handlers, bounded), then `stopAll()` of the sandbox and the records; the cluster keeps running. `--migrate-only` applies
the migrations as the owner role and grants the runtime role (`CIRCLE_HUB_DATABASE_USER`) exactly `RUNTIME_GRANTS`
(records decision 16), then exits 0; the owner role is the operating-system account's own role (the cluster's role under
hub/platform's peer map). When the owner and the runtime role are the same, it migrates without granting and warns.
`--migrate` migrates with the connecting role before serving (a single-role development setup).

## Teams, team spaces and per-resource acceptance (model 42, decisions 150 to 152)

Model 42 asks the following of this package. None of it is implemented yet: the commits that follow do it, and the commands,
pages and tools described elsewhere in this README are what exists.

- **CLI.** `team list|show|create|delete|add|remove`; `pack assign|unassign` take `--team <team>` instead of a user;
  `resource assign|unassign <resource> (--team <team> | --all)`; `resource accept|withdraw <resource>`. `user add` and the
  add-member dialog tell the administrator that a member who is in no team reads no team knowledge and memory. `pack unassign`
  names where a use that remains comes from (a team, or the administrator's default).
- **Console.** The team page lists the teams with their members, workflows and resources; the connection page shows who may
  read a resource. Creating a team, assigning, accepting and withdrawing an acceptance are command dialogs, as decision 124
  has it: the console writes the command and an administrator runs it.
- **Tools.** The annotations of `submit_result` follow the workflows assigned to the caller, not an administrator's default
  use of every workflow (D06 R[4]). `get_nodes`, the memory tools and the share tools take an optional `team`; `GET /state`
  carries `teams`, the teams the account belongs to, and the discovery document names `team-spaces` (section 15 of the sync
  protocol).
- **Upgrade of a deployment.** Take `circle-hub backup` before the deployment that applies migration 32, the one that keeps a
  space for each team: an older program refuses to start on it, so the backup is the only way back. Before the assignment
  of business-system resources is enforced on reads, register the team `team`, add every enabled account to it (the existing
  team space belongs to it) and assign the existing resources to all members. No rule makes an unassigned resource open to
  everyone.

## Decisions

1. `submit_result` is never refused by the server on its schema: the arguments as received go to
   `RunsService.submitResult`, which stores them and answers `SUBMISSION_SCHEMA_VIOLATION` with paths (W07, B05 R[3],
   contracts README).
2. Invalid arguments of the five other tools are tool results (`isError`, `SUBMISSION_SCHEMA_VIOLATION`, empty shape),
   not JSON-RPC -32602, as the brief asks; unknown tool names are -32602.
3. An answer that would violate its output schema, and an untyped exception, are JSON-RPC -32603: an internal failure is
   not a tool result, and no registered code exists for it.
4. The content carries two plain-text blocks alongside `structuredContent` (`tools.ts`): first the text
   from `toolText` (or `FALLBACK_TEXT`), followed by the `modelReferencesText` JSON block (`Machine-readable answer\n...` with
   `original_cases` when present), for clients that ignore `structuredContent`. Claude Code and Codex give a model `structuredContent` alone, so whatever a
   text says stands in a field too: `done`, `notices` and `source_context` of `start_run`, `context_unread` of `list_task_packs`.
5. One SDK `Server` per request and one JSON-RPC message per POST: stateless mode, no batches, no server-initiated
   notifications about tools (`listChanged: false`; a client re-lists tools to see assignment changes). The one state the
   endpoint keeps is the in-memory subscription to resources (see Resources above); a restart ends it.
6. Console sessions live in memory: a restart signs everyone out. The token is kept server-side, the cookie is a random id.
7. The run of a call-log line is taken only when it is a well-formed run id (the `run` argument, or the `start_run`
   answer).
8. A `release.json` that exists but is not a release record refuses to start (a broken release must not look healthy).
9. The tools read the arguments from the server's own parse of the body, never the SDK's validated copy, so the call log,
   the schema check and the runs service see the same object.
10. Contribution schema identifiers come from contracts. Every revision passes the product/source gate; an unsupported
    revision fails closed rather than falling through to generic administrator access.
11. **The server pages content by cursor.** Every text gets `paging: true`; a page cursor is bound to the canonical
    reference the content names and checked once the reference resolves (so a reference that does not resolve answers
    as it would without a cursor). The ranges and text@1 lines of a text without paging stay valid references.
12. **start_run's text uses the engine's detail** (`ServerDeps.runsDetail`, an optional extra filled by the assembly)
    rather than a port change: the production result is passed to the text only when it is the one the answer's
    `result` names; a submit's stored record is looked up after the answer (a failed lookup changes nothing but the way
    to read the rest).
13. **Items are located by one rule** (the text says once how a location follows from the item id) instead of a
    location per item: the ItemProjection.summary contract (id, label and summary only for a long list).
14. **serve refuses `CIRCLE_HUB_TOKEN`**, CLI commands accept it, platform commands never get it (see CLI).
15. **State-changing built-ins act as the operator token's admin** (no `--as`), as the assembly's commands do; `run show`
    uses the module's `assembleCommand` only.
16. **Read-only built-ins read as the operator token's account** (`logs export`, `run show`), as the assembly's listings
    do, so one shell has one identity whatever the command; without a token, `--as` or the only enabled admin.
17. **Revocation is never refused** (`token revoke` of the operator token itself included: a leaked token must be
    stoppable at once); the command then says the operator token no longer works and how to get a new one
    (`operator-token reissue`). Asking before is not possible without the token id of an authenticated token (see Needs).
18. **The knowledge views do not make start_run open-world**: the server names their system (`KNOWLEDGE_VIEW_SYSTEM`,
    pinned by a test to hub/knowledge's `VIEW_SYSTEM`) instead of importing hub/knowledge, as decision 10.
19. **A valid answer is never lost to its text** (`FALLBACK_TEXT`, the reason in the admin note).
20. **The bot host is told where to use its credential.** The frame the Hub hands the host carries
    `mcpDelegation: { token, url, certificateSha256? }` (`bot-delegation.ts`; built in `personal-bot.ts` for the member door
    and for the two channel actions that reach the host). `url` is the origin the request that caused the call reached the Hub
    on (`issuerOf`, the issuer OAuth uses), when that origin is one of the Hub's own, plus `/mcp`; a request from any other
    origin gets no credential at all, because the host starts knowing nothing of the Hub and must never guess an address for a
    member's credential. `certificateSha256` (64 lowercase hex digits; the console shows the same bytes as `AA:BB:...`) is the
    SHA-256 of the server certificate the built-in HTTPS listener serves, not the authority's that `circle-hub tls status`
    prints, and is present only when that request arrived on that listener: behind the configured proxy or over plain HTTP the
    host would not meet the Hub's certificate. The token is the only secret: `redactDelegationTokens` still masks it in logs and
    records, the address stays.
21. **The approval mode is the member's setting, and the Hub keeps it** (`bot_conversation_states.mode`; `personal-bot.ts`,
    `bot-mode.ts`, `PgBotStore.setConversationMode` and `recordHostState`). The host works with the mode it was told; a host
    that was away, restarted or never received a `set_mode` says its own default (auto) in every answer. So: (1) only the member
    changes the mode, by `set_mode` or by the `mode` a `send` or `new` carries (`ChatOperationV2`), and it is kept only once
    the host has accepted it, or while the host is away (socket absent) for a conversation the Hub already has a row for; a
    conversation the Hub knows nothing of cannot be told from another member's, so it answers `503 BOT_UPSTREAM_UNAVAILABLE`
    and writes nothing, and a setting the host refuses (or any other error) is not kept either; a setting kept while the host
    is away is answered `200` with `host_told: false` and a note, so that kept is not read as done; (2) what the host reports
    (status, place in the queue, the question it waits on) is kept as before, but its mode never replaces a kept one, it only
    starts a conversation the Hub has not seen; (3) a `send` that names no mode carries the kept one in the `op` it hands the
    host, so the host is told with the next call; (4) every answer about a conversation shows the kept mode, over a host that
    says another one (`withKeptModes`); an answer that names no conversation and says a mode is about the conversation the call
    named (Circle's host names none in `history`), and the same holds for the answer shown beside a question (`pending_answer`); (5) a message of the chat platform (`inbound`) carries the kept mode too (decision 26).
22. **A decision is the member's first answer** (`recordDecision`, README of records, decision 21): the same answer again is
    passed on to the host once more and answered `200`, a different one is `409 BOT_CONFLICT` and is not passed on. An answer
    is recorded before it is passed on; one that could not be delivered (the host is away) stays the answer, and the same one
    sent again is delivered; it cannot be changed to another. The question it answers keeps waiting until the host has taken the
    answer (decision 26).
23. **The secrets a member saved in his own Circle reach his bot with his own key, which the Hub keeps nowhere** (`personal-bot.ts`,
    `bot-sync.ts`; decision of 2026-11-28 on the goal page's step 17, "已定"). His Circle seals each named secret of its own store with a
    key it made itself and keeps the sealed copies here through `PUT`/`DELETE /api/bot/v1/member-secrets/<NAME>` (a `bot-member-secret@1`
    holding an `encrypted-blob@1`; the Hub checks the shape and never reads a ciphertext). Every call he makes to `POST /api/bot/v1` carries
    the key in the header `Bot-Member-Secret-Key` (43 base64url characters, a 32-byte key); a header that is anything else is
    `400 BOT_INVALID_REQUEST`, and the answer does not repeat it. The frame handed to the host for a call of his has two fields for this:
    `memberSecrets`, his own sealed copies (an array, empty when he has none; left out only when they could not be read, so that a host does not
    take a failed read for "none"), and `memberSecretKey`, the key that came with this call when one did. The key is kept nowhere: not in a record,
    a queue row, the log, telemetry, the call log or an error text (`recordHostFailure` masks it in a host's failure text as it masks the vault's
    secrets, and an answer of the host that carries it is a `502`, as one that carries the model's key is). The frames of the chat channel
    (`inbound`, `decide`) carry `memberSecrets` and never a key: the host holds a member's key only while a request of his is queued or
    running, so a request that comes from the chat platform runs with his passwords only while a request of his own Circle is live, and without
    them otherwise. One member's frames carry only his own copies and only the key of his own call (`hub/server/bot-member-secrets.test.ts`, which
    also looks for the key in the database, the call log, the files and the log after calls that failed).
24. **The bot host's credential is renewed while a request of the member is queued or running** (`bot-delegation.ts`,
    `bot-renewal.ts`, the timer in `app.ts`; the goal page's 17-2: he closes his computer and the bot goes on compiling). The
    credential stays short-lived (`botCredentialTtlMs`, 15 minutes) and reaches the host only over its private socket: with a
    call of the member (decision 20) or from the Hub's renewal, never by presenting an old credential. A timer a third of the
    credential's life apart (`botRenewalIntervalMs`) asks the host `{ owner: '_hub', op: { action: 'working' } }`, answered with
    `{ members }`, the members with a request queued or running; for each of them who may still use his bot (the account is
    active and `isBotEnabledForPrincipal`, as for his own calls) and whose own last call this process remembers within the cap
    (`botRenewalCapMs`, 24 hours by default) it sends `{ owner: <member>, op: { action: 'renew' }, mcpDelegation: { token } }`,
    answered with `{ renewed }`. The token alone: no address and no certificate, which the host keeps from his last call, and a
    renewal that carries one is refused by the host. The chain ends when the host no longer names him, when he or his bot is
    disabled, or when the cap has run out, which is measured from his own last call (`credentialFor`) and never moves with a
    renewal. What the host names is not believed beyond ids of the form the Hub gives, once each, at most 256 a round, and a
    token is minted only for a member whose own call is remembered. A renewal is not a call of the member: no call-log line, no
    record, nothing he can see (his sign-ins and conversation states are untouched, as the app test checks); the Hub counts it in
    its telemetry as a background round `renew-bot-credential`, one for each round in which the host named anybody, its status
    the counts (renewed, ended, not taken by the host, failed), never a member or a token. The members' doors take the operations
    of `ChatOperationV2` and no other, so `working` and `renew` are the Hub's alone. A host older than this Hub answers the
    question with an error: the Hub says so once in its log and the credentials come with calls, as before. After a Hub restart
    nothing is renewed until a call of his: the signing secret and the time of his last call are made and kept in memory, so the
    host's credentials are refused and a request that runs on finds the Hub's tools answering unauthorized (a call of his brings a
    credential that the host now gives the running request). Carrying a request across a restart would take a signing secret kept
    over it (a vault entry read at start, which `createBotDelegationManager` already takes as `secret`) and the time of his last
    call kept with it (a mutable store with a migration); neither is built.
25. **A member's bot uses the components the Hub hosts, with the credential the Hub gave the bot host for him** (`authenticateCaller` in
    `mcp.ts`, taken by `handleMcp` and by `handleComponent`; the owner's decision of 2026-11-28 on the goal page's steps 09, 11 and 17: the bot
    compiles for him and needs the environment component). The endpoint of a component takes exactly what `/mcp` takes: an access token, or the
    credential of decision 20 (the signed `cbd_` token). The caller is that member with the role his account has at the request, and no
    more: a credential of a member who is disabled, one that ran out and one another Hub signed are refused as `/mcp` refuses them, and the
    component's server is built for him alone, whatever an argument names (`bot-host-credential.test.ts`, which also compares the call-log
    line with `/mcp`'s). A console session's token stays refused, and nothing else of the endpoint changed. The host reads the list of components
    from the discovery document at the address its frame gave, so no field was added to the frame, and sends the credential to the components on that
    origin only (Circle, `src/remote_bot_runtime.ts`). Not changed here: `contracts/model.json` D06 R[8] still says the component endpoint takes
    access tokens only (see Deviations).
26. **What waits for the member keeps waiting until the host has his answer, and a message of the chat platform works with the approval he
    set** (`personal-bot.ts`, `bot-mode.ts`, `PgBotStore.answerTaken`, `answersTo`, `conversationsOfInteraction`, `modeOfCurrentConversation`;
    goal page 17-3: "手动模式把要同意的事留在会话里，他在任何一台电脑上点同意"; step 17, "审批设置也和 Circle 保持一致"; step 19, kind 6: "机器人需要他同意（手动审批时）。在企业微信里问他").
    (1) Recording an answer (decision 22) no longer takes the question out of what the Hub keeps for the conversation: `pending_interaction`
    stays as the host reported it, and the state the Hub answers with while the host is away (`queue_status`, `list_conversations`, a kept
    `set_mode`), and every answer of the host about a conversation whose question it still reports as waiting, carries his answer beside it:
    `pending_answer: { interaction_id, decision, decided_at, delivered: false }`, answered and not yet delivered. The question goes when the
    host has taken the answer: after the host's `200` to his `decide`, to the channel's `decide` and to an `inbound` that carries the answer,
    only the question the answer is for (a newer one stays), and only for an answer on record. An answer the host did not take is told to him as
    before (`503 BOT_UPSTREAM_UNAVAILABLE` while the host is away), now with the words that it is on record and that the same answer given again
    goes through; a reason the host gave is told as it is. The Hub does not send it again by itself. (2) What the host reports in its answer to a
    message of the chat platform or to the channel's `decide` is kept as it is for his own calls (`keepHostReport`), so a question the host asks
    in answer to a message of his chat account waits in what his computers read. (3) An `inbound` carries the kept approval mode in its `op`
    (`mode`), as a `send` does, and the adapter has no say in it: the channel's input has no `mode`, and a field it does not know is refused
    (`400`). The message names no conversation: the host puts it in the member's current one and says which that is when it is asked, so the
    Hub first sends the host a `discover` frame of its own (the member as owner, the same model connection, nothing of the message) and reads
    `current` from the answer (`modeForInbound`). The `op` then carries the mode the Hub keeps for exactly that conversation and names it
    (`modeConversation`): the host sets the mode there and nowhere else, whichever conversation the message ends up in. A current
    conversation the Hub keeps nothing of gets no `mode`, and the host works with the one it has. A host that does not say its current
    conversation leaves the Hub a guess, told with no `modeConversation`: it goes by the one he last worked in (the conversation it last heard
    the host report on, or he last set something on), and never lets that guess weaken what he set: that conversation's mode when it is manual,
    or when none of his conversations is manual; no `mode` at all when it is auto and another of his is manual; none either when the Hub keeps
    no conversation of his. An `inbound` that carries an answer goes on in the conversation of that question, with that conversation's mode
    and its name in `modeConversation`. A `decide` carries no mode: the host asked, so it has the mode. (4) An answer that comes with a message of the chat
    platform (`interaction`) goes through the record of decision 22 as a `decide` does: the first answer counts, the same one goes through, a
    different one is `409 BOT_CONFLICT` and is not passed on. The record is of a conversation: the one the adapter names, or else the only
    conversation of his in which the Hub keeps a question with that id, or an answer to it; where there is none or more than one the answer is
    refused (`404 BOT_NOT_FOUND`, "无法确定答案对应的会话，答案没有送给机器人") before anything of the message is kept, and the host is given nothing.
    Needs from Circle's bot host: it works with `op.mode` of `inbound` as it does with that of `send` and `new`, and its page shows `pending_answer`.
    Limits: the question and the answer are read through the id the host puts in its `pending_interaction` (`interactionId`, `interaction_id` or
    `id`); a document that names none is kept and shown as the host reported it, without his answer beside it, and it goes when the host has taken
    an answer in that conversation. A report of the host that is older than the answer it was taken after can put a taken question back until the
    host reports again, and so can a stop of the Hub between the host's `200` and the removal of the question. A question the host raised while no call of his
    passed through the Hub is not known to it until his computer, or a message of his chat account, has the host report on the conversation; an answer
    to it that names no conversation is refused until then. The words "同意" or "不同意" typed as text in a message with no `interaction` are words to the host;
    the Hub does not read them.
27. **A member's bot is not cancelled while it runs a task** (`bot-running.ts`, `cli-admin.ts`; the owner's decision of 2026-11-29, “成员的机器人在跑的时候不允许取消”; widened by decision 28).
    The three commands that take a bot away from members ask the host before they write anything: `bot member-disable <member>`, `bot scope selected`
    (every member who is not enabled one by one loses the bot) and `bot disable` (the model connection, so every member loses it). The console's forms run
    these commands (decision 122), so the command line and the console refuse alike and the answer is the same. Not refused: `member-enable` and
    `scope all`, `bot limit`, the channel and identity commands, and his own `stop` (a call of his at the member door, which a cancelled member could no
    longer make). When this decision was made `bot set` (a leaked key must stay replaceable while members work), `user disable`, `user delete` and `reset` were
    not refused either; the owner's ruling of 2026-11-30 took them in (decision 28).
    (1) **How the Hub knows.** Only the host does. The Hub asks it the question of its renewal (decision 24, `WORKING_QUESTION`: `{ owner: '_hub', op: { action:
    'working' } }`, answered with `{ members }`, the members who have a request queued or running) and believes the ids of the form it gives, with no cap on their
    number. What the Hub keeps of a conversation (`bot_conversation_states`: the status of the host's latest report, and when it came) can be old, so it never
    decides whether a task runs; it only dates one. A request that is queued and one that waits for his decision count as running.
    (2) **A bot at work.** The action is refused before anything is written, and the host is told nothing but the question: `ConflictError` with `BOT_CONFLICT`,
    printed in the CLI's two lines (the category word and a sentence of fact after 错误：, the next step after 处理：; together a call error,
    `formatCallError`): “已被占用：成员 X 的机器人正在运行任务，Hub 最近一次记下它在运行是 <time>，这次操作会取消它。”“请等任务结束后再试；成员自己可以停止他的任务，停止后就可以取消。”
    A member the action would not take the bot from is not named (one enabled one by one under the narrower scope, one already switched off, an account stopped or
    deleted); several who work are named in one answer, in the order of their ids.
    (3) **Since when.** The Hub keeps no time at which a request began: `updated_at` of a conversation is rewritten by every report. So the time is the latest time
    the Hub recorded one of his conversations as at work, said as that, and the answer says when it recorded none (“没有记下它是什么时候开始运行的”). The exact start
    is the host's to say (decision 28); a column the Hub writes when the status changes would be a migration of `records`, which this package does not make.
    (4) **When the Hub cannot tell.** A host that is there and gives no usable answer (an error, no list of members, an answer that is no JSON, a runtime folder
    the Hub does not trust) leaves it not knowing: `RecordsError` with `BOT_UPSTREAM_UNAVAILABLE`, nothing is taken away, and the answer names the missing fact and
    the next step (“暂时不可用：机器人宿主没有回答 Hub 的提问：…”“请管理员检查机器人宿主…”). A host older than decision 24 answers the question with an error, so with such a
    host none of these commands can be done until it is updated.
    (5) **No host.** With no runtime folder or socket (`socketAbsent` of `callBot`) nothing can run a task, as `bot-renewal.ts` already reads it, and the commands go on as
    before: otherwise an administrator could not withdraw a bot from a host that is down. A socket nobody answers on is read the same way since decision 28. Limits: the
    check and the write are two steps, and a member can send his message between them (the task then runs on with the bot cancelled, as it did before); the command and
    the member door share no lock.
28. **The rule of decision 27 holds for seven actions, the host may say since when, and a socket nobody answers on is a host that is stopped** (`bot-running.ts`,
    `reset/bot-work.ts`, `cli-admin.ts`, `cli.ts`, `personal-bot.ts`; the owner's ruling of 2026-11-30, the section “机器人” of the open items of issue 381; the integrator records
    it in `docs/hub-r4-progress.md`).
    (1) **Four more actions.** `bot set`: the model connection is replaced under every member's bot, so every member who has the bot and works is named, as for `bot disable`;
    the first connection has no bot under it, so the host is not asked then. `user disable` and `user delete --confirm`: his account goes and the credential his bot acts
    with ends at once, so the member whose bot works, and only he (`ownerOfBot`: the check is skipped for an account stopped or deleted already, which keeps a retry of a
    deletion that began going on). The check of `user delete` (no `--confirm`) changes nothing and is not held back. `reset`: the Hub is stopped, so every member the host
    names holds it back, whether the bot is enabled for him or not and whatever scope is chosen (his name from the database when it can be read, “一位 Hub 里找不到账号的成员” when it
    cannot). The question is asked in `previewReset`, which the console's preview, `resetData` and the worker all call, so the console's plan says “当前不能执行：…” with the
    refusal and its next step; `resetData` asks again after the backup and before the service is stopped, since the backup takes a while. Both come out as `ResetBlocked`
    (a stage of the reset turns what it throws into `ResetFailure`, so `resetData` throws the refusal itself, as it does for a definition file it cannot read); a
    reset that was refused has stopped nothing, archived nothing and left no journal of a stop. A runtime folder the Hub does not trust is a host it cannot ask, for a reset as
    for the other commands: the fixture of the reset test that made one by hand now makes it private. Each action has its own words for what it would do to the bot and for the
    next step (`wordingOf`): “这次操作会换掉它正在用的模型连接”“这次操作会停用他的账号，机器人用的凭据随之失效”“这次操作会永久删除他的账号，…”“这次重置会先停掉 Hub，它用的凭据随之失效”, and
    “请等任务结束后再试；成员自己可以停止他的任务，停止后就可以换模型连接 / 停用账号 / 删除账号 / 重置”. The built-in commands (`user …`) print a `RecordsError` as its message
    alone, so `refuseWhileBotRuns` of `cli-admin.ts` hands them the refusal as a `CliError` that carries its next step.
    (2) **Since when.** The answer of the host to `working` may carry, beside `members`, `since`: a table from member id to the instant (ISO 8601, UTC, ending in `Z`) at which his
    earliest request that is still queued or running began. The Hub believes a valid instant for a member the host named and nothing else, and then says “它从 <time> 开始运行”
    instead of the latest time it recorded (`askWhoWorks`, `sinceOf`). **Needs from Circle's bot host** (`RemoteBot.working()` of `src/remote_bot.ts`, answered by
    `remote_bot_service.ts`): `since` in the answer to `working`, from the time the host accepted the request (the `at` of the member's message of that request in its own
    record, or the time it was queued), the earliest of the member's live requests; `members` stays a list of ids, so an older Hub reads the answer as before and a newer Hub
    reads an older host's answer without `since`. Until the host sends it the refusals date the task as decision 27 did. A start the Hub could keep itself would be a column
    of `bot_conversation_states` written when the status changes (a migration of `records`, with the compatibility lines that come with one); it is not built here.
    (3) **A socket nobody answers on.** `callBot` says `timedOut` when its limit (`BOT_CALL_TIMEOUT_MS`, 20 seconds, unchanged) ran out, beside `connectionRefused` for a socket
    nobody listens on. Both are `taken-as-stopped` in `askWhoWorks`: the action goes on, and the answer ends with the host's words “机器人宿主没有回答 Hub 的提问（<套接字还在，但没有进程在听 | 没有按时回答>），
    Hub 把它当作已经停止，照常做了这次操作。宿主应该在运行时，请检查并重启宿主进程。” (a line of stdout; stderr when the answer is JSON; the notice of a reset's report). No runtime folder or
    socket stays silent, and what else goes wrong with a host that is there (a reset connection, an answer that is no JSON, an error, a folder not trusted) is still not knowing and
    still refuses; the words for those no longer say “或它没有按时回答”, which a time-out never reaches now: “没有连上它，或它的回答不能用”. Limit: a host that is alive and too busy to
    answer within the limit is taken as stopped; that is the ruling, and the limit is the one `callBot` always had. `AdminCommandOptions.botHostTimeoutMs` is for tests, which
    use a short one with a host that takes the call and says nothing.
29. **A channel runs without a scan-login application; the bot gives an unbound person a code they type on the console** (`personal-bot.ts`
    `channelIssuer`, `botSenderIssuer`, `bindingState`, `handleChannelBindCode`, `adapterHubAddress`, `channelStatus`, `waitForChannel`,
    `notifyChannelBound`; `bind-codes.ts`; `console/settings.ts`, `console/console-posts.ts`, `console/live.ts`, `cli-admin.ts`; decision 230, the
    owner on 2026-12-07). With a scan-login application the adapter turns the bot's sender id into the platform's member id and the
    channel names a person under the tenant's issuer, as before. Without one `refreshChannel` hands the adapter a `configure` without
    `identity`, the adapter passes the sender id on unchanged, and the channel names a person under an issuer of the bot
    (`sha256(["bot-sender-v1", bot])`); the channel door, its file door and the route of `/api/bot/v1` take the issuer from `channelIssuer`,
    and `bot channel-start` needs only the channel. Bindings made under one issuer do not count under the other: `bot identity-set` and
    `identity-remove` push the new configuration to a running adapter at once (`pushChannel`; a failure is left to the 30-second sync), and the
    personal settings count a binding under the current issuer only. **Codes.** After an `inbound` refused as `CHANNEL_IDENTITY_UNBOUND` the
    adapter asks for `{action:'bind-code', subject}`, answered before the member lookup with `{code, expires_at}`: six digits, ten minutes,
    the same code while one waits for that sender (`BindCodes.issue`, one store per assembly, `bindCodesOf`; never in a record, a log or the
    call log; a restart voids them). The member types it on their personal settings (`POST /console/settings/identity-code`, field `code`):
    `BindCodes.take` gives the sender, which is bound to them (`bindExternalIdentity`, the same change record as a scan) when the code was
    issued under the issuer the channel uses now, and the adapter is asked to tell the sender (`notify` frame, best effort). A malformed
    code is 400 with what was typed, a wrong, expired or used one 400, five wrong ones from one account in ten minutes 429, another binding
    in the way 409. The 企业微信 card is a live module (`member.identity`, read from `member-external-identity@1` records, sent to the member alone).
    **Connecting.** The console's “保存” runs `bot channel-set` then `bot channel-start`; the channel profile's `hub` is optional, and
    without it `refreshChannel` picks the first HTTPS origin this deployment declares, else a loopback one. `channel-start` asks the adapter's
    `status` frame (500 ms apart, 15 s at most) while it is still connecting, then answers by what it says: connected, refused (exit 1, with the
    errcode), kicked (exit 1), failed (exit 1), unanswered (an older adapter: “适配器已接收启用请求” as before), or still connecting. The card shows the state the adapter reports
    (`channel_connection_state`, asked with a 1-second limit while the page is drawn). **Needs from Circle's WeCom adapter** (`apps/wecom`):
    accept a `configure` without `identity`; ask for `bind-code` after an unbound refusal and tell the person; answer `status` and `notify`.
30. **The model is chosen as Circle's login does, from what the bot host lists** (`personal-bot.ts` `hostProviders`, `hostModels`;
    `console/bot-model-steps.ts`; `cli-admin.ts` `bot providers`, `bot models`; decision 231). The Hub calls no model and keeps no list of
    services: the host answers `{owner:'_hub', op:{action:'providers'}}` from Circle's own presets and `{action:'models', provider, base_url?,
    key}` by asking the service (35 seconds; the answer never holds the key). The console's first step runs `bot models --json` with the
    service, address and key from the form, keeps them in the process for ten minutes bound to the administrator and used once (the key
    never goes back into a page), and offers the listed models; the second runs `bot set` and `bot test`. The bot's name is the model's.
    Without a list from the host the card offers the form typed by hand.
31. **The MCP instructions name the product lines the caller reads** (`instructions.ts`, `mcp.ts`; decision 231). One paragraph after the
    one on local tools names "<product> <line>" for each line with a current root (and "<product>" for an unversioned root) of the products
    the caller may read, and asks for product questions to be answered from those manuals with `get_nodes` search and their paths; the
    lines are read once a minute per caller. Without one the instructions are exactly `SERVER_INSTRUCTIONS`. With eight lines the text
    stays below the 4,096 characters that Claude Code shows of it (`instructions.test.ts`; `contracts/README.md` says what each client shows).

## Limits

- A member's sealed copies travel in every frame for him and the host refuses a frame over 128 KiB (`BOT_INVALID_REQUEST`, "the body is too large"
  to the member). So `PUT /api/bot/v1/member-secrets` bounds them: at most 256 copies for one member and 96 KiB together (`413 BOT_INVALID_REQUEST`
  for the copy that would go over; a copy of a name he already has replaces it), and it keeps a copy only for a member the bot is enabled for
  (`503 BOT_DISABLED`; listing and removing still work). His Circle is not told which bound refused a copy beyond the answer's sentence.
- No per-user rate limit or concurrency cap; the process-wide body budget bounds the memory request bodies take. An
  explicitly configured internal listener needs network restrictions and, if required, a TLS proxy.
- `handler` used without `listen()` checks Host against `config.port` (0 accepts nothing).
- The upload's structure summary parses on the event loop (up to 16 MiB); media type sniffing is heuristic.
- `tools/list` asks `WorkflowStore.summaries` once per call and, when no input slot is external, `forUser` once per
  assigned pack to see `expected_sources` (see Needs).
- The content of a large source read by reference is in the text and in structuredContent, as MCP gives both; the JSON of
  the whole answer is no longer sent a third time.
- The knowledge page asks `builds` and `currentRoot` per version line (fine for tens of lines).
- The run page shows each submission up to 256 Ki characters; the rest stays in its record.

- **Circle 技能主目录的边界**（`scripts/real/circle-home.ts --profile skills`）：glob 守卫在执行前核对路径；判定与实际 glob 之间仍有时间窗口，只有能够创建软链接或改名目录的进程才能利用它。这个主目录的信任前提是：只安装集成者按包清单摘要核过、并通过下述检查的技能代码。模型的直接写文件、改名工具均被拒；execute 仅放行这些已安装脚本的路径和限定参数，不是通用命令入口。脚本的摘要核对及安装由集成者负责。
  安装前须对发布目录运行 `node scripts/real/skill-script-safety.ts <发布目录>…` 的清单扫描；它核对原始文件摘要，覆盖客户端脚本、它们引用的辅助模块和内联技能钩子，拒绝建链接、目录改名、保留链接的复制，以及无法静态核对的代码入口。`scripts/real/skill-script-safety.test.ts` 测试这个门禁。新增调用须由集成者显式复核；登记绑定文件路径、具体调用及整个所在方法的源码片段摘要，片段变化即失效，不按函数名整体放行。
  Jev 的普通临时文件原子替换由集成者在 2026-10-24 单独复核：它不能创建软链接，目标是目录时 rename 失败。外部进程不在这个专用主目录的威胁模型里。仓库测试自动发现包清单中带客户端 tools 的包，并扫描客户端入口（`tools/` 下的脚本和内联技能钩子）以及它们按相对路径引用到的全部模块；只在 Hub 沙箱里运行、没有客户端脚本引用的 `functions/` 模块不在这道门禁里，由 Hub 的包沙箱约束；客户端脚本引用了清单外或无法解析的模块仍判为不通过；必须包含 case-compile 的客户端工具和 Jev 所在的 knowledge-contribution 包，缺包或空覆盖都会失败。每条调用点登记也必须在扫描范围内恰好用到一次。运行 `node --test --test-concurrency=1 scripts/real/circle-home.test.ts scripts/real/skill-script-safety.test.ts` 核对这条边界。

## Tests

```sh
node --test "hub/server/**/*.test.ts"
npx tsc --noEmit
```

Every test uses a temporary PostgreSQL from `hub/testing/postgres.ts` (one cluster per file, a fresh database per server),
temporary directories, synthetic packs and fakes (`hub/server/fakes.ts`: invented product line, `192.0.2.0/24` addresses),
in-memory operator tokens and loopback only:

- `mcp.test.ts`: streamable HTTP via SDK client + raw POSTs, tool schemas/annotations (`start_run` open/closed-world), `isError` matrix, absent=forbidden, call-log redaction/traceparent/sessions/revocation, concurrency, `__proto__`, paging cursors, stored-result lookups, and failure isolation.
- `for-model.test.ts`, `text.test.ts`, `text-history.test.ts`, `dispatch-note.test.ts`, `admin-fixes.test.ts`: which texts of an answer a model gets in English and what is quoted, what each text states, stored results of older shapes, and the steps of an administrator. Every text is checked for Chinese outside a quotation.
- `http.test.ts`, `console.test.ts`, `cli.test.ts`, `units.test.ts`: `/healthz`/`release.json`, request-target/Host/Origin/DNS-rebinding guards, body budget/graceful close, CSP/CSRF/cookie security and read-only console views, operator-token/user/log/run CLI escaping, and unit parsers.
- `run-export.test.ts`: the pure `exportRange` of the complete run export (`Range` reads of one export in pieces): the pieces of every size join to the export and each carries the `ETag` and `Repr-Digest` of the whole and the `Content-Digest` of the piece; an end past the export is cut; a range outside the export or not written as one `bytes=<first>-<last>` is 416 with the length; an `If-Match` that is not the export's ETag is 412 for every range, judged before the range. No database and no server.
- `local-tools.test.ts`: raw local-tool export, `Cache-Control: private, max-age=31536000, immutable`, auth-gated `If-None-Match` (`304`), `Vary: accept`, and deterministic `application/gzip` tarball packing/unpacking.
- `bot-mode.test.ts`, `bot-pending.test.ts`: the approval mode and the decisions of the member's bot (decisions 21, 22 and 26), against a stand-in bot host on the private socket that works with the mode it was told and asks before it acts when that mode is manual: a question that waits until the host has taken the answer, an answer that comes by the chat platform's channel under the same record and rule as one from Circle, and the mode a message of the chat platform carries.
- `bot-running.test.ts`, `bot-cancel-running.test.ts`, `reset/host.test.ts` and step 17 of `tests/story`: a member's bot is not cancelled, replaced, stopped or reset away while it runs a task (decisions 27 and 28): the question to the host and how its answer is read (since when included), the words of the refusals, and the commands against a host on a real socket that answers, is silent, is absent or died, with the console's form and preview beside the command.
- `model-token-routes.test.ts`, `model-token.test.ts`, `access-auth.test.ts`: the token a start_run answer hands the model (R01 R[16]): the routes that take it and the ones that refuse it, the lookup of what the Hub handed out (one issuance for calls that arrive together, a failure that leaves the answer alone) and the check of a request body for it.
- Assembly tests are in `assemble/README.md`; `start_run` engine answers are tested in `hub/runs/engine/start-result.test.ts`.

## Deviations from the brief

- **submit_result** is not parsed by the server (decision 1); the brief says every handler parses its input.
- **serve migrates only with `--migrate`**: the task text says main.ts migrates unless disabled, but records decision 16
  and the platform contract run the Hub as the runtime role with `migrate: false` and migrate in `serve --migrate-only`.
- **ensureHubDatabase** is called only when the database is the platform's own socket (`<data dir>/run`); a server
  configured with another database (tests, development) never touches a cluster.
- **Call log**: protocol methods are logged too (B08: every MCP call), and transport refusals of authenticated callers;
  a GET is not (it is the client's probe the specification answers 405, in every session). A failed MCP tool call adds a
  schema-redacted preview (at most 1,024 UTF-8 bytes) to the administrator reasons, visible in `logs export` and the
  console. Each error is logged with its code and any supplied path. Its message and fix are omitted because they may
  repeat an input or document text. The caller still receives the complete error. The preview keeps argument keys and
  declared identifiers, numbers, booleans and enums. Other values, including workflow parameter values and values of
  personal-space calls, are represented by type, length and a 12-digit digest prefix. Credential checks apply before
  storage. Successful calls have no preview.

  A personal workflow name supplied without `pack_space` is a team-catalog identifier on this call. A tree address
  with a missing or mistyped root likewise has no established personal owner. The preview can show these identifiers.
  The existing D05 R[3] administrator notes already describe the attempted pack or root lookup.
  Outside personal-space calls, `product`, `version` and `build` appear as supplied. Free-form object keys are kept
  even in personal-space previews. A `get_nodes` call without an argument object (`null`) is not classified as personal.
  Its preview contains no supplied values and the logged error has only its code and optional path.
  The receipt, service JSONL, observability skill and non-administrator views exclude the private diagnostics.
- **Batches** are refused (decision 5). A client that negotiated protocol 2025-03-26, which still had batching, must send
  one request per POST; the SDK clients do.
- **Console form posts** must come from this server's own origin (stricter than "a loopback origin"): SameSite does not
  separate ports, so another local web page could otherwise post the login form.
- **CLI**: `user enable` was added; `logs export` is the viewer's view (an admin's has the admin notes). The
  state-changing built-ins take no `--as` (they act as the operator token's admin); the read-only ones keep it, and with
  a token it may only name the token's account.
- **`token revoke` of the operator token itself** is carried out and then said (decision 17), where a reviewer asked to
  refuse it or ask first: refusing would block stopping a leaked operator token, and asking first needs records to say
  which token authenticated (Needs).
- **`serve` refuses `CIRCLE_HUB_TOKEN`** instead of removing it (the task allowed either; reasons in the CLI section).
- **The endpoint of a hosted component takes the bot host's credential** (decision 25), where `contracts/model.json` D06 R[8] says it takes access tokens only ("同一个只认访问令牌的检查"): the model wins, so the integrator changes that sentence of R[8] to say that the check is `/mcp`'s, the host's credential included; this package has not touched the model.

## Needs from other packages

- **runs**: export the record visibility rule of the engine (its `recordReader`, or a "run of record" predicate) from
  `hub/runs/api.ts`, so the server uses one rule instead of restating it in `readers.ts` (`runOfRecord`); until then the
  server follows the engine's kinds and shapes (the engine's `readers.ts runOfRecord` takes `run` first, as the server
  does). `canSeeRun` is exported already.
- **records**: `checkVaultKey(vault)` was added to `hub/records/api.ts` as a function over `Vault.get` (this package may
  edit only `api.ts`, not `vault.ts`); a `Vault.checkKey()` method in `vault.ts`, if records prefer it, would replace it.
- **contracts / runs**: a `reads_external` flag on `PackSummary` (an external input slot or `expected_sources`), so
  `tools/list` does not load every assigned pack to derive `start_run`'s open-world annotation; the engine knows which
  of a pack's sources are the Hub's own knowledge views and which reach an external system (an `expected_sources`
  function that returns only knowledge views still counts as reading outside here).
- **contracts / knowledge**: the system name of the knowledge views (`knowledge`) as a constant of `contracts/src/views.ts`,
  so hub/knowledge (`VIEW_SYSTEM`) and the server (`KNOWLEDGE_VIEW_SYSTEM`, pinned by `units.test.ts`) use one.
- **records**: optionally, the token id of an authenticated token (for example `authenticate` answering it beside the
  Principal), so that `token revoke` could ask before revoking the operator token itself instead of saying so after
  (decision 17).
- **knowledge**: (1) `builds` and `diffRoots` take no principal, so the server checks the reader's lines first; a
  principal-aware variant (like `getNodes`) would keep the check in one place. Contribution readers use the schema id
  exported by contracts and filter through the knowledge layer.
- **platform**: confirm the owner role of `serve --migrate-only`: the server uses the operating-system account's own role
  and grants `CIRCLE_HUB_DATABASE_USER`.
- **records/contracts**: a protocol code for an upload over the size limit (already requested by records); the server
  answers `SUBMISSION_SCHEMA_VIOLATION` at `/file_path` until then.

## 包内本地工具的原字节下载

`/local-tools/<包>@<版本>` 返回发布清单的规范 JSON 字节，包号是其 SHA-256；后接清单路径时返回该文件的原字节，连同 Content-Digest 和 ETag。每次请求先核 Bearer 令牌，再经 WorkflowStore.forUser 核对版本分配和退役状态；版本必须带 tools/。没有本地工具、清单外路径、穿越路径、编码斜杠和版本引用格式不对的回答字节相同（404）。版本不存在、已退役、技能包没有安装这三种也答 404，但各说各的一行话：事实加下一步，用的是 `pack-words.ts` 的 `packRefusal`，和 `list_task_packs` 说同一件事的句子相同（英文，读的是程序和模型；命令行另有中文的一句），引用写完整的 `<包>@<版本>`，免得客户端把三件事当成一件去试别的版本号；版本存在而没有分配答 403，说明谁能分配（D05 R[3]）；账号停用答 401，与令牌不可用相同。真实原因另写在管理员日志：版本不存在、未分配、已退役、技能包没有安装、账号停用、没有本地工具、清单外路径、路径含 `..`、编码或保留字符、版本引用格式不对，各记各的。同一进程里，一个用户和一个版本在一分钟内复用已经核对过的解包，避免按文件把整包再哈希一遍；这一分钟里每次请求仍问分配和退役，发出去的那个文件仍重算 SHA-256。复用的解包已被改动或丢失时，这次请求把它重新打开一次：逐个文件核对，按存储的原件补好再答。共享 Host/Origin 检查先行，出口只收 GET/HEAD，不经过 MCP、不增加工具。

`/run-export/<运行>`（决定 104）把运行、最近一次已受理结果和该结果的原样提交以规范 JSON 交给运行发起人和管理员，供客户端在本地生成产物；`/run-export/<运行>/run` 只给运行本身，第一次受理之前也能取，供客户端工具读冻结的条目（决定 155）；`/run-export/<运行>/sources/<sha256>` 返回绑定在该运行上的一份原件的原字节（`artifacts.sourceForRun`：只给运行可见者、只给绑定的原件、只在读取层级允许时给字节），带 Content-Digest。每次请求先核 Bearer 令牌，只接受 GET 和 HEAD；别人的运行、未绑定的原件和形状不对的路径都答 404，没有已受理提交时答 409。完整导出可以按字节范围分段读，每一段单独验证，读失败的一段可以单独重读（所有者 2026-12-20 的决定；24 条用例一批的结果约 18 MB，决定 241 事实五）。GET 带 `Range: bytes=<起>-<止>` 时只答这一段：只接受一个范围，止可以省略，止超出导出末尾时取到末尾。答复是 206，头里有 `Content-Range`、`Accept-Ranges: bytes`、整份导出的 SHA-256（带引号，作 `ETag`）、这一段的 `Content-Digest` 和整份导出的 `Repr-Digest`。读第二段起，客户端把第一段答复的 `ETag` 作为 `If-Match` 带上：`If-Match` 是 `*`，或列出的 ETag 里有这份导出现在的，照常答；都不是就答 412，不给导出的字节。导出在两段之间变了（例如又受理了一个新的结果）就是这种情况：两份导出的字节不会拼在一起。写法不是一个 `bytes=<起>-<止>`，或者起点不在导出之内，答 416，`Content-Range: bytes */<总长>` 给出导出的长度。先判 `If-Match`，再判范围。412 和 416 的正文各是一句话，写明收到的请求头和这份导出的情况。别人的运行仍答 404，不带这些头。不带 `Range` 的请求和以前一样，整份答 200，不带 `ETag`。只有 GET 完整导出（`/run-export/<运行>`）看 `Range` 和 `If-Match`；别的路由、HEAD 和 409 不看，`If-Range` 也不看。带不带 `Range`，每个请求都重新读出整份导出再取这一段，所以分两段读就读了两次整份导出。调用日志里 200 和 206 记成功，412 和 416 记失败，各有一行说明。`/run-export/<运行>/history`（决定 182，模型 W06 R[8]）列出同一被判对象此前在目标上的核验（`run-history@1`）：读者按同一条规则读得到的运行里，作业已结束且已生效的那些，每个运行给锁定的构建，每个作业给计划运行、结束时刻和逐条目的动态层终态；晚的在前，先列最近的几个（缺省 8 个，`?limit=<1-8>` 只能调低），再往前看到 96 个为止，补上最近几个里没有的条目和没有的通过：每条用例一个运行的编译，最近几个只盖得住几条用例（这是这些路由里唯一的查询参数，别的查询答 400）；没有此前的核验答空列表。只交已记录的事实，不判断。每次请求写一行调用日志（工具名 run-export），不含令牌和正文。 `/run-export/<运行>/knowledge`（模型 K05、D06 R[2]）一次给出运行锁定的产品知识根：每个节点到叶子、照这位读者读子树时看到的样子，首行之后每行一个节点（`run-knowledge@1`），带 `content-digest`；同一个根的内容对所有可读者相同，进程留着最近两个根的结果，每次仍核对读者能否读这个根；没有锁定根、读者读不到或根是知识空间时答 404。客户端按摘要留在本地读，不再逐页用 get_nodes 读同一个不变的根。每个条目另带 `fragments`：组成里列的来源片段，顺序与读引用时给的 `grounds` 相同（`get_nodes` 的节点视图不带）。知识树没有记录原文的先后（一个节点的条目按类别、原文、摘要排），先后只留在来源片段里，客户端按其中的行号把一个节点的条目排回原文的先后。 `/run-export/<运行>/inputs`（决定 232）回答这个运行开出时封存的输入和现在开运行会封存的是否相同（`run-inputs@1`，`deps.runs.exportInputs`）：工作流包、知识（照开运行时同一个函数解析）、每一份从外部系统读来的原件，以及这次运行的预订下设备上的构建（`devices`：Hub 像预订时那样当场重读设备，和运行锁定的构建比较；没有预订的运行为 `null`）；`changed` 为 `null` 表示现在答不出。只给运行发起人和管理员，别人的运行答 404。它会读外部系统，也可能触发知识的按需重读，所以客户端只在要接着做一个较早的运行之前问一次。

`/run-export/<预订>/components` 给预订人看这套环境和在用的安装包差在哪里（`environment-components@1`），供客户端在开始以前更新。每次都现问一次网关，不占用环境。每一项和 `start`、`held`、`refused`、`busy`、`unread` 的意思见 `hub/dispatch/README.md` 的“更新执行器自己的组件”。没有能更新的，或者预订不是自己的，答 404。

发送前重新核对摘要和大小，存储被改动时不给文件字节并记管理员日志；调用日志只留包号、引用及路径的摘要与长度，不留令牌、文件内容或原路径。下发不改写、不重新打包；客户端运行结果仅为“客户端预览”，Hub 沙箱中的重算核验算数。Circle 没有为此新增界面。

客户端用 `circle-hub local-tools install <包>@<版本> --digest <包号> --into <目录> [--hub <地址>]` 安装。令牌仅从标准输入读取，不接受令牌参数或环境令牌，不打开数据库或密钥文件；没有部署锁时只允许回环，已有数据根的部署设置可锁定内网 IP 和端口，环境冲突或指定不同地址在读令牌之前拒绝。下载直连该字面 IP，不走环境代理、不跟随重定向；内网 HTTP 明文令牌可能被网络观察者看到。先钉住规范清单的包号，再按清单下载全部原文件并重算大小、摘要及响应完整性头；同级私有临时目录全部通过后才改名，任一失败清理临时产物。SIGINT 和 SIGTERM 会删掉这份临时目录。上次安装留下的锁目录，以及所属进程已经不在的临时目录，由下一次安装清掉；所属进程还在的临时目录留着。已有目标相同时答“已安装”，不同时拒绝，不覆盖。改名撞上已有目录时，按那份目录再核对一次。连不上 Hub、令牌无效、版本不可用、完整性不符和本地写失败，各有自己的下一步，不都说成 pack.json。

`circle-hub local-tools verify <目录> --digest <包号>` 必须带包号。先比目录里 pack.json 的 SHA-256 和这个包号，不等就失败；再按 pack.json 重算每个文件，指出第一处不符的路径并列出多出的文件。只读，不联网，拒绝链接。清单里某个文件的摘要或大小不符时，报的是这个文件的路径。它也能核对集成者手工安装的完整清单目录。同步修改清单和文件会得到另一个包号，用发布时的包号核，这一份过不了。输出只含包号、版本、文件数、字节数及不符路径，不含文件正文或令牌。没有运行任何下载代码。

客户端中立契约（任何 MCP 客户端同样适用，不只 Circle）：`list_task_packs` 的每个包带 `digest`，带 `tools/` 的包还带 `local_tools`（文件清单和钉到 id@version、包号的安装命令，不带令牌）；`start_run` 的回答为本次冻结的版本重复同一披露。没有 `circle-hub` CLI 的客户端按同一协议直连本出口：`GET /local-tools/<包>@<版本>` 取规范清单、核对包号，再逐文件取原字节、核对大小与 SHA-256，全部通过才改名落盘。建议安装根用通用的技能目录 `~/.agents/skills/<包>/`（保留清单相对路径，含 SKILL.md 与 pack.json），Circle 与 DeepSeek Harness 都读这个目录。包规程里的 `%HUB_URL%` 是 Hub 的 MCP 端点基址、`%HUB_TOKEN%` 是 Bearer 令牌：客户端在本地工具执行时展开，模型只写名字，令牌的值不进模型参数、结果、日志或 Git。不替命令展开占位符的客户端（Claude Code、agy 这类通用 MCP 客户端）用 `start_run` 回答里的 `client_token` 代替 `%HUB_TOKEN%`（R01 R[16]）：它是调用者本人权限的短期令牌，十二小时失效，可在控制台吊销；它会进模型的上下文，这是有意的例外，因为模型经 MCP 本来就有同样的权限。用这种令牌发起的调用不再附新的；同一个调用者剩余超过两小时的令牌原样再给，只留在进程内存里。本地工具是包作者发布的代码，Hub 只做静态扫描不是沙箱，客户端安装与执行前由人审阅并放行。本地跑出来的结果只是“客户端预览”，算数的是 Hub 的重算核验；产物生成所需的在运行、已受理结果、原样提交和绑定原件字节走 `/run-export/<运行>`（决定 104）。支持 macOS 和 Linux，Windows 不做。

读取说明收尾（hub-read-absence）：管理员备注上限 2,000 字，MCP 当前只写理由条数和管理员详情入口，不拼接理由原文。MCP 把每条完整理由分别交给 CallLog，迁移 4 的 call_reasons 在同一调用事务中一次批量写入；管理员查询与控制台“完整理由”展示它们，普通读者、调用记录正文和 JSONL 均不带完整理由。理由按序、只追加，重复 span 不重写；NUL 与不成对代理项先规范化。结果记录引用重查两次仍缺时，给出的是缺少引用这一事实，不改已经算出的校验结果；同一提交再交可恢复引用而不多算修复轮。缺陷计数的持久口径是上述 metric=1 理由行数，按追踪／运行归属查询，不另向模型回显内部异常。

结构摘要超过文字预算时，get_nodes 按实际结构行与行内偏移分页，用同一引用的 cursor 续读，不伪造原文件字节区间，也不把摘要称为原文；通用预算的回退说明仍带可读入口。旧适配器不声明 cursor 能力时不能凭空承诺分页，需要提供可公开的结构摘录入口。

Needs：登录停止的具名管理员请求、处置后的自动重读等 hub-unknown-exits 的请求记录接口；未接入前不声称已发出请求。按运行开始时授权读取冻结输入的第 9 条仍等整合者通知相关依赖合并，本分支没有改成绕过当前查看权限。

首轮复核补充：管理员理由只在数据库私有字段查询；calls JSONL 和重建路径均不序列化私有摘要或完整理由，短理由也不例外。

可重试读取的下一次时刻统一由本次调用的 Hub 时钟计算；get_nodes 按引用读取也向解析器传入同一时钟，不另取 Date.now。

喂入清单、冻结序号与未知出口在正文渲染和降级渲染后整份放在追踪尾行之前（决定 158，原来的 6,000 字符上限把其余部分指向模型看不到的 structuredContent）。

Independent integration review: Antigravity reviewed fixed merge `2967a45b` without executing tests or contacting a
system. The reviewer found no static blocker in the procfs header fix, service ownership checks, or integration of the
Linux unavailable-memory path. Synthetic Mac/Linux test results remain separate from this source review and do not
establish target-server, real-user or production-network behavior.

个人知识的目录或整个空间授权不包含版本审计历史；本人可以列出历史，被授权者页面明确说明历史仅本人可见。个人引用统计同样只给本人，HTML 与 `/console/api/knowledge/node` 共用所有者检查和个人索引；授权读取内容不授予读取统计的权限。

第三阶段以全部实际读者检查替代第二阶段的临时个人依据拒收：个人条目和原文可按当前授权读取，结果的每个依据及底层来源须对全部结果读者可读，否则返回 `RESULT_GROUNDS_UNREADABLE`。仅事实工作流与缓存回执同样检查；撤回使用读取包装中的 `grounds_withdrawn`，旧结果保持原字节。共享目录仍拒收无法完整检查的原文，使用 `SPACE_CONTENT_UNINSPECTABLE`，不误报为命中凭据。团队产品目录由 Hub 登记，版本记录不署为随机读取成员。

决定 135 的页面重做已取代第三阶段临时界面，移除“知识入库流程”卡片。空间栏与知识／记忆切换沿用当前权限，目录以名称层级显示；个人原文与条目分开列出。来源：所有者确认的决定 135 及任务页 `kw-console.md`。

第二阶段第二轮索引修正：`get_nodes` 搜索可返回 `warnings`（注册错误码、未检索范围、说明与处理办法），正文和控制台同时显示；可用匹配继续返回，不宣称全部范围已检索。单条索引及当前版本限额由 Hub 配置，产品与团队条目分别计量。超限或索引未完成不会让 `/console/search` 整页返回 500。团队页容量提示区分个人原文／历史容量、当前版本索引额度与仍保留的历史磁盘占用。


决定 135 第三阶段：“记录”页增加按授权人／接收人索引读取的个人知识与个人包授权历史。普通成员只看本人参与的授权；管理员仅看全体管理员授权，看不到成员间的授权。每次还核对记录正文的受众，错误索引不构成披露依据。提交共享只呈现安全元数据，管理员可见全部，成员只见本人；成员／时间过滤和各来源分页沿用当前页面，工具／运行过滤时不混入无关事件。团队目录显示为层级名称，拒收回执也显示目标；不展示提交原文、个人文件字节或未经处理的参数。
Run source information identifies uploader declarations: binding an own ordinary upload makes it readable to the run's
current actual readers in that run only. The console and MCP text show this scope; a bare source read gains no permission.
References the submitter could not read remain absent diagnostics. Reader checks do not rerun fragment parsers, and an
unreadable-reference observation in a stored result never authorizes reading the referenced body or a raw submission.

知识条目、节点、运行及结果的撤回提示仅列当前可读的引用；其他上级依据只给数量。控制台和 MCP 的文本、结构化返回均保留这项提示，不暴露其他目录或摘要。

The knowledge page switches between knowledge and memory while retaining the eight global navigation places. Memory
uses password sessions, the existing same-origin/CSRF form boundary and independent directory grants. Its plain-text
editor and history never execute Markdown; sharing previews write nothing and confirmation rechecks limits and
administrator changes. MCP memory modes stay within get_nodes and upload_file and return no evidence reference.
Personal workflows offer no named-document, business-system, lease or dispatch actions; team management is separate.
Memory audit views disclose only participant/all-administrator grants and safe share receipts, never private text.
Administrators also retain participant visibility for their own sent/received member grants, without seeing unrelated
member grants. Memory refusal actions and unchanged-write receipts are unavailable through generic rec: reads for every
role. The records page alone shows an ordinary owner's refusal code and generated field/line labels, never free-form
messages or payload/intent digests. Administrators see only bounded counts, filtered by record creation time and actor;
the count queries read index metadata rather than refusal bodies. Older refusal rows use the same existing actor index.
Client automatic loading and synchronization remain outside this Hub-side task.

Owners select only verified personal entries for batch sharing. Each entry has a read-only ordered preview and is checked
again independently at confirmation; a failure stops later checks and duplicate entries link to their actual team address.
Team rows show submitter, source and merge time. Administrator member metadata contains personal historical bytes and
current all-administrator grant counts only, without titles, content counts or personal version activity. Workflow cards
show assigned enabled member names to administrators, or the generated unassigned label when none remain. Members see
the team scope. Personal grant templates apply only to personal packs; administrator authority is unchanged.
Credential refusals disclose field names and line numbers without matched values.

Layout review of decision 135: received workflow/skill cards have their own group, and share history resolves readable
statements with team links or refusal reasons. Personal and team trees omit repeated namespace roots; counts derive
only from visible space rows or memory documents. Knowledge and memory use generated state chips, readable capacities,
grouped byte counts and minute-level local times. Version history is collapsed by default and uses descriptive names;
an ordinal appears only when the available history determines it. Source addresses remain unchanged.
Directory actions sit beside the title. Each grant dialog has one POST form for preview and confirmation, preserving its
selected audience and exact username through a same-origin/CSRF-protected redirect; confirmation rechecks authority.
Revocation uses a secondary or danger control. Narrow tables scroll within their own boxes, while state/time/count and
scope labels stay on one line. Synthetic layout captures are evidence for presentation only, not permission checks.

Decision 138 review item 5 masks cleared personal source directories in sharing receipts, team-entry provenance and
source links. Public team destinations, statements and safe receipt facts remain visible; immutable receipt bytes are
not rewritten. The marker comes from model 26 display metadata. Console contexts cache only the metadata flag for one
request, and both members and administrators retain the normal raw-record refusals. The real-Hub regression uses
synthetic console passwords through testConsoleCredentials and verifies team content remains available after purge.

Decision 138 step-2 review item 9 displays the generated local synchronization status in personal/all knowledge and memory views, with a CSRF-protected own-account return-to-Hub form. Local personal node/search/memory reads are empty, including a run started without a personal root. Team content and workflow execution remain available. The password-session form checks epoch and current state and starts a new empty epoch; it cannot target another member. Old forms never restore purged personal content. Originals independently held by runs retain their existing reader restrictions and read-tier checks; personal knowledge links and grants are removed. The HTTP transport is described below; MCP still exposes only six tools.

### Personal sync commit integration (decision 138, step 4)

Console and MCP personal knowledge/memory writes participate in the same state and capacity boundary as internal sync
commits. A rendered personal write form carries its epoch and refuses stale content after purge and resume; the service
also rechecks the epoch after asynchronous admission. Existing MCP inputs remain unchanged, and only six tools are
exposed. Memory answers report the generated conflict status and count instead of silently selecting a candidate.
The dedicated HTTP route and own-account mode controls are described below.

### Personal sync HTTP and mode controls (decision 138, step 5)

The protocol itself is specified for any client or server in [docs/protocols/knowledge-sync-v1.md](../../docs/protocols/knowledge-sync-v1.md)
(decision 137); this section records the Hub implementation. HTTP statuses come from `PERSONAL_SYNC_ERROR_STATUS` in
contracts/src/sync.ts, which also generates the specification's error-code table.

The dedicated `/api/sync/v1` routes implement the versioned contracts in contracts/src/sync.ts: state, clients,
sessions, frozen inventory, missing objects, batch upload/download, CAS commit, operation receipts, abort, mode check
and mode change. They accept live access Bearers only, including registered OAuth clients; cookies, console-session
Bearers and setup codes do not authenticate. There is no model tool or proxy to this API. Host, exact own
Origin, HTTPS/proxy authority, no-store, body limits and shutdown use the existing listeners. JSON must be unambiguous
UTF-8 with no duplicate keys; compressed request bodies and unknown fields/query keys are refused.

Admission is shared across listeners/tokens/devices by account. Responses are bounded along with request bodies by
one global budget. Session ownership is checked before body parsing; current account/token and epoch are checked again
before sending a private result. Unknown and foreign sessions/operations return the same refusal. Logs use the fixed
sync route prefix and never print exceptions, tokens or client content.

Each authenticated, admitted request to a valid route/method has append-only started/finished action metadata: actor, server token ID/OAuth client,
separately declared device UUID, route template, times, counts, state identities and actual HTTP outcome. Titles,
paths, device names, original/quote bytes and body arguments are excluded. A failed start audit prevents work. A failed
finish audit returns a retryable response; upload/commit/mode receipts let the caller recover a committed operation.

The console uses its own password-session routes with CSRF and same-origin checks. Local mode requires a fresh
pre-check and explicit purge confirmation. The same service transaction changes mode, purges the scoped payloads,
and stores a content-free receipt and audit; failure rolls everything back. Restoring Hub mode calls the existing
owner-defined function and creates a new epoch, without UPDATE privilege on personal_spaces. Old purge receipts remain
replayable but never clear the new epoch. These receipts contain no personal bodies. Personal views show generated
mode/status labels and last successful sync; administrator member details expose mode and sync time only, without
device IDs or personal titles. The pre-check cannot count unpersisted read-only share checks: it reports that count as
unknown and explains their re-verification instead. Team copies and local copies remain; an older backup can restore
older personal content.

### Personal sync acceptance boundary (decision 138, step 6)

Acceptance 49 uses the frozen v1 exchange vectors directly as HTTP bytes, rather than re-encoding test expectations
with server code. Two devices create sibling memory revisions, observe a stale CAS refusal, retain both conflicting
heads with no automatic session memory, and resolve them with an explicit child. Knowledge exchange preserves raw
BOM/CRLF bytes and trailing editable whitespace; the Hub re-verifies quotes and marks a fabricated quotation unverified.
Existing cases cover transport retries, foreign/absent equivalence, stale console forms, clear/resume and independent
run-original retention without widening reader rights. Authentication/admission/audit failures and transaction rollback
remain covered by server and records regressions. These are synthetic Hub checks, not evidence of a deployed Circle
sync client; the client and release/deployment remain outside this task.

The fourth review moves account admission ahead of every audit append. Unknown sync paths and wrong methods consume
the same in-memory account request count but create no audit rows; requests refused as over quota also append nothing.
Valid admitted operations retain their started/finished metadata and rollback/recovery behavior. Admission failures
cannot grow the append-only record store without bound by changing paths, methods, tokens or declared devices.

Token-scope decision (Claude, fourth review of 5509e847): v1 access tokens have no per-route scopes. A client holding a
member's MCP access Bearer can also call that member's sync API and, after a fresh pre-check and explicit confirmation,
purge their Hub copy through `/mode`. This is accepted for v1: local copies are unaffected and can be synchronized again.

Decision 137 (owner, 2026-11-03) supersedes that last point additively, as the v1 capability `purge-confirmation` of
docs/protocols/knowledge-sync-v1.md section 15: `/mode` to local with a token alone records a pending request
(`personal-sync-purge-request@1`, bound to account, epoch and request hash, ten minutes) and answers 403
`SYNC_PURGE_CONFIRMATION_REQUIRED` with `detail` and `confirmation`. The owner confirms it on the console's sync
settings (password session, CSRF, explicit checkbox), which performs the recorded request; the client's identical retry
replays the receipt. Errors carry `detail` (capability `error-detail`), the registered when/fix text of the code; the
401 stays a plain `Bearer` challenge. `GET /.well-known/knowledge-sync` (`sync-discovery.ts`) is unauthenticated and
names the sync base, capabilities, the `<issuer>/mcp` resource, the local-tools base and the MCP tool and argument for
team memory reads and sharing, checked against the generated tool contract at startup.

Provenance (decision 137, owner additions of 2026-11-03): an MCP `initialize` with `clientInfo` appends an
`mcp-client-declaration@1` record linked to its call-log line. The Hub stays stateless but issues an `Mcp-Session-Id`
(a UUID) in every successful initialize answer, and the declaration is indexed by account, token and that id only;
`Circle-Session-Id` is kept in the declaration when sent. Personal and team entries written through `upload_file`
store it as `client` (a declaration) only when the request carries that issued id with the same token; otherwise they
name no client and the console shows 客户端. There is no fallback to another session or to the token alone. Entries projected by
a sync commit name the audited sync request as their `session`, and the sync audit is indexed by request. The
console's entry detail shows 写入来源 to the author and administrators: writer, time, session and the client name as
recorded (the reported clientInfo, the OAuth client's registered name or the administrator's token label, as written;
客户端 when nothing was reported). Where the name came from appears only under the technical details.
The API remains outside the six model tools; per-route token scopes are deferred, not implemented or implied here.

### Owner rulings on issue 141 (2026-11-03, supplement to decision 137)

Task page: `docs/hub-r4-tasks/rulings-141.md`. Model version 35 (K01, R01 and B02 rules; protocol code `GROUNDS_PURGED`;
`validity_status.grounds_purged`, `sync_field.single_item_share`, axis `member_handover_status`). All four are additive to sync v1.

1. **Single-item sharing from 仅保存在本机** (capability `share-single-item`, `POST /api/sync/v1/share`,
   `personal-sync-share@1` → `personal-sync-share-result@1`). `PersonalKnowledgeSync.shareItem` decodes exactly the
   entry revision, its quotations and its own source revisions and chunks (anything else is `SYNC_OBJECT_INVALID`), and
   `KnowledgeSpaces.shareSingle` runs the checks of `share()` in the same order on those bytes. Merged: a team entry,
   team-held source copies (`admins: true`, declared by the uploader through `team_mark`) and team source records; no
   personal record, payload or sync object is written, so it works in mode `local`. Every outcome appends a
   `knowledge_share` receipt whose `single_item` names item, revision, `team_mark`, epoch, the hashed operation key,
   the request hash, the client path and the raw SHA-256 of the sources (indexes `knowledge.share.operation`,
   `knowledge.share.item`). The receipt is the idempotency record; a later share of the same item replaces only the
   account's own earlier single-item team entry. The team mark itself is client-local and never on the wire except as
   `team_mark: true`. The route is listed in `PERSONAL_SYNC_CAPABILITY_ROUTES`; the frozen `http.json` is unchanged.
2. **First-connection notice** (capability `first-sync-notice`): `personal-sync-state@1` carries `never_synced`, true
   while the account has no row in `personal_sync_operations` or `personal_sync_mode_operations` in any epoch. The
   default mode stays `hub`; Circle shows the notice (separate Circle change).
3. **Purge removes run-held copies.** Migration 24 adds append-only `run_original_purges` and a dedicated guard on
   `run_originals` that allows a DELETE only by the owner-defined purge after it recorded the removal.
   `hub_purge_personal` records and removes every independent copy of the epoch's originals whose holder is not a team
   knowledge source (`hub_run_citations`), then purges as before; `hub_finish_independent_objects` skips purged
   targets. This also applies to member deletion, whose sync-epoch purge uses the same function; account-epoch run
   inputs and frozen pack files keep the #139 retention. `/mode/check` adds `run_held_originals` and `affected_runs`
   (part of the check hash and of the mode audit); the console confirmation names both and the reason. `RunDetail`
   gains `grounds_purged` (from `PgPersonalPayloads.purgedRunOriginals(run)`), shown on the run page as
   根据不可用 with the `GROUNDS_PURGED` text. Records keep their digests; nothing is rewritten.
4. **Member deletion hands private workflows and skills to the deleting administrator.** `PersonalPacks` registers a
   hand-over with `PgMemberDeletions`. The preview lists each private version (`member_handover_status`) as `transfer`, `present` (the
   administrator already holds that digest) or `conflict` (same pack and version or another kind in the
   administrator's space; not moved, purged with the account) and folds the plan into the checked state. `prepare`
   appends, in the transaction that begins the deletion, exact copies (manifest, files, captures, original check
   report) as `personal_pack_version` records of the administrator plus a `personal_pack_transfer` with `from` (index
   `personal.pack.handover.from`). Grants do not move; a dependency that named the deleted member's space explicitly
   no longer resolves. An administrator deleting their own account hands nothing over. The deletion dialog and the
   host command list the receiving administrator and every version's outcome.

Tests: `hub/server/sync-rulings.test.ts` (1, 2), `hub/records/personal-run-originals.test.ts` and acceptance 49 (3),
`hub/runs/packs/member-deletion.test.ts`, `hub/server/console/member-deletion.test.ts` and acceptance 54 (4).

## Exact capacity controls (decision 140, phase 5 block 4)

`capacity.ts` is the shared one-decimal KB/MB/GB formatter for member metadata, my space, memory limits and quota errors.
Exact byte evidence remains in focusable design-system Tooltips, or alongside formatted values in MCP/CLI plain text.
Only owner/current-admin metadata is exposed; no new ProtocolError fields or tool modes are introduced. Over-limit
messages use the committing transaction's used/limit/remaining/requested facts rather than a later read of the quota.

Team's administrator inspector opens an adjustment Dialog with separate decimal amount and generated MB/GB unit fields.
The server uses BigInt rational conversion: no negative, exponent, unknown unit, fractional byte or unsafe integer is
accepted. Exact finite decimal backfill preserves old non-MB quotas without rounding to the one-decimal display. An
extra client `bytes` field has no authority. Existing session, current-admin, CSRF and Origin checks apply. Lowering the
limit preserves content and shares; the Dialog explains that later writes stop until capacity is available. This is the
logical retained knowledge/original/version and memory charge, not filesystem free space or active context quota.

### Permanent member deletion

`circle-hub user delete <member-id> --dry-run --json` reads the exact current deletion scope and returns a confirmation
command. Execution requires `--confirm`, that operation id, the checked state and epoch. An intervening write invalidates
the check. After preparation has sealed the account, a live administrator can retry `user delete <member-id>
--operation-id=<id> --confirm`; the same operation returns its existing digest-only completion receipt. The last active
administrator cannot be deleted. Names are not accepted as deletion targets, avoiding accidental deletion of a fresh
same-name identity.

The password-console team Inspector links to a GET-only deletion preview and shared Dialog. It shows counts and the
command without private names, paths or bodies; the console has no direct deletion POST or command bridge action.
`GET /console/api/members/<id>/deletion` exposes only the same administrator preview/progress. A sealed unfinished
operation displays waiting and recovery instructions, never a false success. Deleted identities use the generated
account_display_name placeholder throughout team provenance and member views, with the separate account_status badge;
they retain deletion time and offer no reset,
re-enable, quota or token controls. Team content and exact already-authorized frozen copies keep their original rights.

Deletion follow-up checks remove tombstones from name-based member search and refuse them as new private knowledge,
memory or pack grant targets. A new account with the same username is a separate identity. Team/member/record display,
run inventory and MCP lease-context holder names use the generated deleted-account label; immutable source/audit records
keep their original identity references. The migration owner function checks the actual purge manifest and counts again
before sealing; CLI callers cannot make the deletion receipt report a different scope.

Synthetic visual reproduction uses Node 24 with CHROME_BIN and console/testing-member-deletion-browser.ts. It starts an
isolated loopback Hub and browser profile, verifies real HTTP status/content, checks keyboard focus and internal table
scrolling, and writes six deletion and team-list states in both themes at 1440, 1024 and 390 px. It neither opens a
personal browser profile nor touches a deployed Hub. The task page records the actual inspected matrix and checks.

Deletion display polish uses account_status.deleted (“已删除”) separately from the account_display_name.deleted_member
placeholder (“已删除的成员”). A tombstone Inspector places the content-width member tag beside a neutral status badge.
The preview shows six content categories, including prior versions and exact original captures; technical storage counts
and the manifest remain inside the closed “查看清除清单摘要” disclosure in preview, pending and completed states. The
console instructs execution in Circle on the Hub host and has no deletion confirmation button or write route.


Administrator CLI listings use the generated deleted-member display term too: `user list` masks names in text and JSON
without changing ids or stored tombstones. Pack owners/assignees, lease owners/holders and share subjects render the
placeholder with the stable member id, so two deleted identities remain distinguishable without printing stored names.
Token listings (all accounts or one id) also mask tombstone names, retain member and token ids, and never print token
secrets. Historical publish-right revocation and assignment removal use the placeholder in their confirmations too.


The serving assembly sweeps orphaned pack extraction stages after the vault check and before parser refresh/listening;
command-time assembly never performs this sweep. Startup logs the removed count only. Cleanup failure stops startup
with a fixed path-free message, and neither private-root links nor matching stage links are followed outside the roots.


A full private publication queue returns HTTP 429 with “发布校验繁忙，请稍后重试”, using `LimitError` without a new protocol
code. Upload refusal awaits deletion of the unpacked root before replying; accepted work still follows the checked
30-minute stage/confirmation flow. Queue admission is two running overall, one per member, plus eight waiting overall
and two waiting per member. A refused request neither occupies a slot nor waits for another publication to finish.


The console's principal-name resolver uses the request-scoped principal port directly, without a second untracked name
cache. Team rows use their already batched identity projection and mask tombstones; deleted members produce no active
Circle rows. Destructive account and personal-payload operations retire the enclosing read generation, so retained
adapters cannot serve pre-deletion identities or private content within that request.

Deletion screenshot checks additionally observe the real external CSS response, parsed stylesheet rules, SRI metadata,
per-response script nonce against the actual CSP and live theme switching. The synthetic browser uses an isolated profile;
no owner profile, deployed Hub or private credentials participate.

### Sync admission after an early disconnect

Body reading checks an already-aborted or destroyed request before reserving bytes or attaching stream listeners.
Authentication, the started audit and the locked sync-state/capacity read can yield while the peer disconnects; an
earlier abort event is not replayed. Such a request finishes with the existing 499 audit and releases the body budget
and account write admission through the normal finally path. It does not keep a write slot until a later request or
rate-window reset. The real HTTP regression pauses both state reads, observes both server aborts before resuming them,
then requires two aborted audits and an unchanged 200 for the next write.

The named-document regression creates its legacy-shaped private runs in an empty database at migration 18 and then
applies every remaining migration. It still refuses the old personal run, including one owned by an administrator,
for an administrator-only named document. Inserting that missing-package shape after upgrade is also required to fail;
the frozen-package trigger and all reviewed migrations stay unchanged.

### Administrator team-space capacity

The team Inspector shows retained team usage only to administrators and reuses the member capacity Dialog, exact
MB/GB conversion, CSRF checks and quota action. The team header exposes an Inspector link so the control remains
reachable when narrow layouts hide the default Inspector. Lowering the limit keeps existing data; later writes can
retry after an administrator increases capacity. Member views expose neither the control nor team numeric usage,
and the same restriction is enforced on service reads, writes and capacity-error details.

Team/member management pages omit capacity metadata and controls when a management-only host has no knowledge port
or has not enabled spaces. Password sign-in and member-management forms remain available; absent capacity is not
reported as zero usage. Errors from a present capacity service still propagate rather than hiding failed accounting.

## 通用技能和工作流的组成（模型 43，决定 153、154）

控制台的“通用技能”是独立入口（`/console/skills`），工作流页只列工作流。技能页写它提供的模块、解析器和用到它的工作流；工作流详情的“组成”列内嵌的模块（发布时核对过）、声明的连接、知识和命名文档。技能的安装和卸载是对应 `pack install`、`pack uninstall` 的命令对话框。命名文档列在“连接”页，只给管理员看，写入仍用 `circle-hub doc put`。界面不用“插件”一词。


## Reset orchestration ownership (2026-11-13)

The owner's 18:40 decision moves reset orchestration into `hub/server/reset`. The server classifies current records, checks references, invokes migrations and protected export/apply, controls the dedicated worker and restores the original database after a failed operation. The CLI and console use these same operations. Platform provides only verified native backup, database archival and empty-database creation; no platform module reads Hub records or configuration shapes. Protocol schema identities use their declared contract constants, including `KNOWLEDGE_CONTRIBUTION_SCHEMA`. No dependency exception is added for reset.

T8：submit_result 的未派发/目标拒绝/已证明未执行注记按 outcome 保留具名原因与下一步；带预检 result 引用不再显示为设备输出已取回，不由未执行推断用例判断错误。

## Bundled skills (documentation and call observability)

`list_task_packs` includes the manifest-pinned `hub-doc` and `hub-observability` team skills (`hub/server/bundled-skills.ts`) for every caller: they are added after the member-capability filter, are not assignments and are left out of the pack context. `get_nodes` reads their declared text files (`SKILL.md` and `references/*.md` under `hub-doc`) directly from the verified release bytes. These are built-in method files, separate from the publication registry and from sources admitted as evidence.

`get_nodes.observability` reads call metadata or a bounded MCP trace tree using the authenticated caller. The records and telemetry readers resolve the live account role. The response omits call payload fields, administrative notes and trace status messages; diagnostic replies bypass read recovery. On this line the session filter reads the call log without a dedicated index; the indexes are left to the next schema migration.

## Hosted components (D06 R[8])

The Hub hosts generic components, each a standard MCP server, in its own process: `POST /components/<id>/mcp` (`components.ts`; the address is written once in `component-path.ts`). The server package names none of them. `ServerDeps.components` (the `HostedComponent` of `hub/ports.ts`) is what the assembly hands over: `assemble/components.ts` is the one file that names the components an installed Hub brings up (a pack exception in `package-edges.json` and a `core-names-no-pack` entry in `exceptions.json` say so), `assembleHub` starts them once the leases and dispatch exist and not for a command assembly (`AssemblyOptions.components` is `false` or a list of factories for a test, each with or without the `id` and `title` the assembly declares for it), and its `close` closes them after the app has answered what was in flight and before dispatch ends the lease pool. A component's id is lowercase letters, digits and hyphens (at most 64 characters), its title at most 120; an id that is not allowed or is taken twice is refused where the app is made.

For every request the Hub does what it does for `/mcp`, so that no component has to and none can leave it out. The Host and Origin checks, the draining while the app stops (a JSON-RPC 503 with `Retry-After`) and the traces come first (`app.ts`). The caller is who `authenticateCaller` (`mcp.ts`, which `/mcp` takes its callers from too) makes of the Bearer header: an access token, or the credential the Hub gave the bot host for a member (decision 25). A console session's token is refused with the sentence of `/mcp`, a token or a credential that does not work gets the 401 challenge of `/mcp` with the metadata of the component's own endpoint in it (`sendUnauthenticated` in `mcp.ts`; decision 221), and a revoked token, a credential that ran out and a disabled account stop at the next request. The component's server is built for that `Principal` alone (`serverFor`); nothing an argument says about who is calling is read, and what a component does with such an argument is its own refusal to make. The body is one JSON-RPC message of `application/json` within `limits.maxRequestBytes` and the body budget, UTF-8, never a batch, never with the caller's own token in it. Every request of an authenticated caller writes one call-log line as a call of that member, the line `/mcp` writes for the same caller, with no token id for the bot host's credential (the tool name or the method, the result, the code a tool refused with, the arguments only as a digest and a size, what an error said as the administrator's note), after the answer is ready and before it is sent; a notification and the GET probe for a stream have none. A server that cannot be built or a handler that throws is answered with the Hub's internal-error sentence and the trace id, its own message is the administrator's note, and the Hub goes on.

Not done here: sessions (nothing is kept between two requests, so no `Mcp-Session-Id`) and the keepalive of long calls (a component answers within its client's own timeout). Tool names are logged as the component names them; the six tools of `/mcp` are the only ones the Hub's own endpoint has, and a component's tool is unknown there.

`GET /.well-known/knowledge-sync` lists the hosted components (`components`: `id`, `title`, `endpoint` on the origin the request came on, sorted by id) and has no such member when none is hosted. The console's connections page shows them to an administrator beside the business systems as provided by this Hub: one line for each component, read-only, no address and no account to enter, and a link to the page below (`hostedComponentsCard` in `console/connections.ts`). The cards that show the client entry of the Hub list the address of each component under it (`componentEntriesNote` in `console/context.ts`): Circle brings these entries in by itself, any other MCP client adds each address as one more entry.

The page of components (`/console/components`, `console/components-page.ts`; decision 201) is the administrators' place for them: a navigation entry only an administrator has, and for a member the neutral page every administrators' page gives him. It is read-only and names no component. It lists what the assembly tried to bring up, the ones that did not start too: `startComponents(deps, entries, attempts)` of `assemble/components.ts` fills `ServerDeps.componentAttempts` (an entry of the assembly's list may declare its `id` and `title`, so that one that fails is listed by name; the operator's log line `第 N 个托管组件没有启动` is kept with its attempt and shown on the page, never what the error said), and without attempts (a Hub assembled by hand) the page lists `ServerDeps.components`. For each component: its title, its id, the address of its endpoint on the origin of the request (`endpointOn` of `component-facts.ts`, the address the discovery document gives, with the sentence that the client adds it by itself) and whether it is served. For a served one: what it says of itself, the tools it offers and how each was used in the last 24 hours. What it says of itself is the optional `HostedComponent.facts(caller)` (labelled values in Chinese, `null` for a value it cannot read): `readFacts` bounds it (a dozen facts, labels and texts cut), and a component that rejects, does not answer within five seconds or answers what is not a list is unknown, as is a `null` value; unknown is shown as 未知 and never as zero. The tools are what the component's own server lists for the administrator who looks (`serverFor(caller)`, asked in memory through the SDK client and closed afterwards): the name, the description as the tool wrote it (shown as data), and `readOnlyHint` and `_meta['circle/requiresUserInteraction']` as only reads, changes something or asks the person first (a tool that declares neither is 未知). The calls are counted in the call log, as the administrator who looks reads it, from 24 hours before the request: for each tool its calls and the calls that were not `ok`, from the newest 500 lines (more is shown as 至少), with the link into the records page for that tool. The call log keeps the name of the tool and no component, so a tool is counted by its name: two components that name a tool alike are counted together, and so is a call of that name that was refused at `/mcp`. No member is named on the page.

`circle-hub component list [--json] [--as <admin>]` (`cli-component.ts`, registered with the other administrators' read commands) says the same of each component, less the tools: its title, id and address, whether it is served and what it says of itself. It is a process of its own and hosts nothing, so whether a component is served is what the running Hub's discovery document says, asked at the address the configuration gives (`http://<host>:<port>`; unknown, with the reason, when no Hub answers there or the configuration has no fixed port), and what a component says of itself is read by starting it in the command over the Hub's records and leases, which serves nobody and writes nothing. Needs from another package: `hub/records/trace-names.ts` has the command's trace name `run-component` (`hub/telemetry/names.test.ts` wants one for every registered command).

What the Hub hands a component besides its records, leases and dispatch (`HostedComponentDeps`): a run port (`runs`, `assemble/component-runs.ts`) and the Hub's own act for a member's environment (`environments`, `assemble/environments.ts`). A component that starts runs on a member's behalf declares a grant (a `RunGrant`: one pack and the values one of its parameters may take; `startComponents` takes it from the factory), and the port reaches no further: a start of another pack, another value or a personal-space pack never reaches the engine, a start inside it reaches the engine with `CallContext.authority` naming that one pack, so the user need not have it assigned, and the engine still applies every rule of a run to him; a component without a grant is handed a port that starts nothing. No `RunRecord` field says a run came through a component (that needs a field in the run record, `contracts/src/run.ts`); the call log has the component call and the run is the member's own. `environments` writes only what an environment of a member needs and no request of a member writes otherwise: the inventory document, the copies of a registered verification program's documents and the executor derived from it (as the first enabled administrator, the member named in the note), and answers which executors cover which environments and whom they are given to. `unbind` (decision 222) is the inverse act for an environment that is being unregistered: the executor the Hub derived for it is disabled and taken back from everybody it was shared with (its owner keeps it, so that the name stays his to register again), in the same turn of the environment as a binding. A derived executor that has been disabled makes no environment known to `known`. The inventory the Hub published for an environment that nobody has registered any more and that no derived executor covers is read by administrators only (`assemble/environment-documents.ts`). `createClaimGuard` (`assemble/claim-guard.ts`) is the lease service's guard against making an administrator's environment one's own. The documents the Hub writes for an environment are read by those who may use it and by administrators (`assemble/environment-documents.ts`, the `restriction` of `docs.ts`): the reader of named documents asks, after its own rule (a run of the reader's own, of a workflow that declares the input), whether the document is an environment's (a derived executor names it or its content is that executor's inventory; or it is the inventory the Hub published for a registered environment no executor covers) and refuses it with `SOURCE_NOT_PERMITTED` to an account that may not use that environment, saying whose the environment is and who holds it now (never what the document holds).

Installable verification programs (decision 214, `D06 R[9]` as amended; `assemble/program-kits.ts`, `assemble/environments.ts`). An administrator places a kit under `<data root>/program-kits/<id>/`: `kit.json` (`program-kit@1`: `id`, `title`, the `files` with their SHA-256 and size, the `script` among them, and `executor`, the definition every program installed from the kit is registered with, without what each has of its own) beside the files; a kit whose manifest or files do not fit, a link in place of a kit and a directory that cannot be read are named in the operator's log and offered to nobody, and so is a kit whose file no longer has the digest the manifest names. The Hub knows nothing of what a kit installs. `prepareProgram` (asked by a component for an environment that has no program at all, or whose program a member installed from other files of the kit than the Hub holds now) needs exactly one kit, a jump host that is a host name or an IP address and not a local one, and a Hub address the jump host can use (not a loopback one). The key of the program is made once and stored as the named secret `PROGRAM_KEY_<ENVIRONMENT>` (the reason names the member); asking again reads it and never changes it, so a running program is not locked out by a second registration. It opens a download grant in memory (`ProgramDownloads`: one per environment, valid for an hour, forgotten by a restart) and answers one command; while a grant of the same owner, kit, Hub address and facts is valid the same command is answered. The command fetches `GET /program-kits/<code>/bootstrap.sh` into a variable, compares its SHA-256 with the digest written in the command and only then runs it: a transfer that failed, stopped half-way or was altered runs nothing and says so. The route and `/program-kits/<code>/files/<name>` take no token: the code, 256 random bits, is what the Hub made for that one environment, only the files the manifest lists are served, and the request log names the path without the code. The script fetches each file, checks it against the manifest's digest, exports `PROGRAM_KIT`, `PROGRAM_ENVIRONMENT`, `PROGRAM_HOST`, `PROGRAM_KEY_SHA256` and `PROGRAM_DEVICES` (JSON), every value single-quoted, and runs the kit's script with `install`. The transfers do not verify the Hub's certificate (`-k`), since a jump host does not know a Hub's own certificate: what is run is decided by the digests. The Hub keeps the address the script was fetched from. `attachProgram` takes the receipt: the address must be `https`, without user, query or fragment, on the jump host the environment is registered with, and that host must be the one that fetched the script of the environment's valid grant (so a receipt is the receipt of an installation the Hub handed out, and the Hub is not sent to an address somebody names); the key in the vault must be the one the grant was made with; no other program may be registered at the address. The Hub then reads the certificate there (`hub/dispatch/program-reach.ts`), refuses one whose SHA-256 is not the receipt's before any key is sent, calls the program once with the key over a connection that trusts that certificate alone (so the program must present a self-signed certificate that names the jump host's address; 401 or 403: installed with another command; another status or no answer: refused), and registers or updates the program of that environment, one receipt at a time for an environment: the kit's `executor` with `enabled: false`, no resources, `target` `program-<environment>`, the address, the certificate as `ca`, the secret reference, `precheck_context.installed_kit` and, as `precheck_context.installed_kit_files`, the digest of what the kit hands a jump host (`ProgramKit.content`: the script's name and every file by name, digest and size; the title and the definitions are not part of it, so a kit that gains a further definition is the same content). `program()` finds the program installed for an environment when no program is registered at the address a registration writes, and gives a program installed for one environment to no other. It says `reinstall` of a program a member installed when the one kit the Hub holds has other files (`another`), or when the program was registered before the files were kept (`unrecorded`): the component then hands the command again while the environment stays bound, and the receipt of that installation updates the same registration with the present files (decision 234). What fails inside the Hub (a kit file that cannot be read, the vault, a kit whose `executor` the registry refuses) is written to the operator's log and answered as the Hub's own trouble; nothing of a key, a code or a certificate is logged.

Kits in use (`kits.ts`). What installs a program on a jump host the first time is a program kit, above. A new release of the executor's component on a test environment, and the Python packages of its test hosts, come as another kind of kit: `kit.json` (`component-kit@1`: `kind`, `family` of a component or `name` of a set of libraries, `release`, for a component `needs` with the one workflow that works with it and the oldest version of that, for libraries `python`, the `files` with their SHA-256 and size; no other member, because the program on the jump host refuses one), its signature and the files, all in one JSON file (`component-kit-file@1`: `kit_b64`, `sig_b64`, `files`, at most 9,900,000 bytes). The kit in use is the current revision of the named document `kit-component-<family>` or `kit-libraries-<name>`: one name has one current revision, the earlier ones stay readable, and a backup, an export and a reset have it. `docs.put` refuses a kit under another name, one whose files are not those that its `kit.json` lists, and one that `needs` a version of a workflow that the Hub has not published. The signature is not checked here, because the keys that count lie on the jump host. The same kit put again moves the pointer too: its time says that the kit is in use anew. `kits.kitsInUse()` answers document, kind, name, release, `kit_sha256` (the digest of `kit.json`, which an environment reports), `needs` and that time.

A run that installs a kit names it as `kit:component:<family>` or `kit:libraries:<name>` in an input slot that accepts these types and nothing else, so no member brings bytes or chooses a version. The reader is told the workflow of the run and the run it follows (`ExternalReadContext.workflow`, `.predecessor`), wants the live booking of the caller with exactly one enabled executor of that workflow (`ExecutorRegistry.bookingExecutors`), and stores the request file for the runner: `{"schema":"<workflow>@1","attempt":…,"kit_b64":…,"sig_b64":…,"files":{…}}`, for a component with `registered_rule`, the one document that the executor names in `input_documents`, byte for byte as it is registered. It is refused where another enabled executor of the same devices names another document for that slot, because that one would not read the new rule. `attempt` counts the runs of that workflow after this booking, from 1. The file has the read tier `function_bytes_only`: the functions of the pack and dispatch read it, a model, an export of the run and the feeding of the knowledge do not. Its facts (`meta`: `kind`, `name`, `release`, `kit_sha256`, `attempt`) are for the projection and for people. `doc:doc:kit-…` is refused in every run.

`docs.put` takes one more option for a document that the Hub itself registers after an effect: `expected` moves the pointer from that revision only, tries once and stores nothing when the document has another one. The run that led to it stands in the note: a move that names a run would put run history into the protected configuration.

Several programs at one address (decision 223). One program verifies for one workflow (its `proof`); what the same program does for another workflow is another registered program at the same address. `environments.program` takes the programs an environment means by an address as a set when each proves something else (`proof.package` and `proof.requirement`; two that prove the same thing, or that name different documents for one slot, are refused as before), answers with the first and the documents of all, and `bind` derives an executor from each, hands each the copies of the documents it names itself and gives each to the owner. A further program that cannot be bound (its registration lacks something, the environment lacks a device it probes) leaves the environment bound to the first, and a further definition of a kit that cannot be registered leaves the program registered by its first (the ones after it wait for the next registration of the environment); the operator's log says why. A kit names such further definitions in `also` (at most eight, no two proving the same thing): `attachProgram` registers a program for each, at the address, with the certificate and the key reference of the first, and `bind` registers the ones an environment lacks when its program was installed before the kit carried them (`registerFurther`: the kit of the same id, nothing new trusted, the program not called). This is how a member's environment gets the executor that installs a build beside the one that verifies cases.

What the first real installation and the review after it changed (2026-12-03). A receipt is taken from any address that fetched the script of the command (`fetchedFrom` is a list of up to 16 addresses, the first ones stay), so reading the script elsewhere after the jump host ran it does not invalidate the installation. The jump host of an environment that installs must be an IP address: the Hub knows which machine installed by the address the script was fetched from, which a name could never equal, so a name is refused when the command is asked for (and a receipt for one is refused). Limits that follow from the same check: a jump host that reaches the Hub through a proxy or an address translation is seen under the other address and its receipt is refused; and an environment whose program is gone (a jump host that was installed anew) is still found bound to its registered program and is offered no new command, so an administrator has to change or remove that registration first. A kit's definition is registered at the version of its workflow that is in use (`proofInUse`), and `publication-follow.ts` moves a verification program with each publication like an enabled executor: a kit is not rebuilt because a workflow was published. `get_nodes` normalises the bounds of an observability query to the stored form of an instant.

## Members' own knowledge bases and versions without a manual (goal page step 08 kind 12, step 15 kind 4)

- `start_run`: when the engine reports what the Hub did when it accepted the run (`StartRunDetail.notices`), the answer says that and nothing of the items (`TextContext.done`). For any other run that locked a version, `version-notes.ts` adds, after the line that names the build, what the knowledge package says of its manual (`manualOf`): absent (the version is named, the system that answered is named, the two ways on are given in words: wait for the documents or go on with the developers' spec as a source), published since the root was made, or unknown; and, when the reader has attached sources of his own to the version, that he has. Looking this up never fails the run: a failure is a note in the administrator's call log only. The words are not stored in the run record.
- `get_nodes`: a search by words also searches the caller's own knowledge bases and the general ones (his passages first, on the first page; a failure to search them is a warning, never an empty result without a word), and the first page that holds the top of a version's tree carries `supplements` (structured, in the model block, and as lines after the manual that say they are his own and not the released manual). `mcp-resources.ts` describes a base by who may use it now and gives the effective visibility in `_meta`; identifiers with an underscore are addressable.
- CLI, administrators only: `circle-hub knowledge flows [--json]` lists the bases members built (title, maintainer, kind of source, who may use it, what the maintainer asked), never their content; `circle-hub knowledge flow-set <知识库标识> <personal|public> [--reason <一行原因>]` decides who may use one. Both are registered in the command registry (`knowledge.flows`, `knowledge.flow-set`), so the console and the command bridge take them from there.
- Console, administrators only: `/console/knowledge/flows` (the tab "成员建的知识库" of the knowledge place, `console/knowledge-flows.ts`) lists the same rows with a form per base; the action `knowledge-flow-set` (POST `/console/admin/do/knowledge-flow-set`) runs `knowledge flow-set` through the command bridge with the administrator's own session. For a member the page is as if it were not there.
- Limits: the supplements ride beside the tree in the answer of `get_nodes`; they are not part of any root and are not bound into the sources of a run. The reset selection classifies `knowledge-flow-visibility@1` with the knowledge records.

## The documents of a member's own knowledge base are his alone (the owner's decision of 2026-11-29)

An administrator reads the documents of a member's own knowledge base only when the member shared them, and for another member's own space he is a reader like any other member. What is asked by every door he has was asked and tried on a Hub (the story tests of `tests/story/step-08-own-knowledge.test.ts`):

- Closed before and after, pinned: his own space (originals, entries with and without a ground, folders, versions, search in every scope, `resolve_reference` by root or by run), a run that bound them (not even the run is his to open), the console pages that show or link to them, and the call log, which holds argument digests and no content. The refusal is the code a member gets (`SOURCE_UNAVAILABLE` for a source and a space; a root that is not his is as absent to him as to any member).
- `circle-hub original export` (`cli-admin.ts`) followed only the visibility of the capture. It now also exports an original the member shared with the administrator (the knowledge space's own rule, `mayReadSource`: a folder given to all administrators or to him by name, until the member takes it back), and a held (`retain_only`) original is no longer the administrator's when it is one member's own capture (`personalOwnerOf`).
- The uploads a base names (`flowSourceReferences` of `knowledge-flow@1`) are marked private to the maintainer when the run that registers the base is stored (`runs/engine/flow-documents.ts`, the same `private_member_artifacts` the inputs of a private run go into), bound to the run or not.
- An upload that no base names and no run binds is its uploader's alone too (the owner's ruling of 2026-11-30, B02 R[3]; the story `S08-12 他上传了一份文件，没有放进他的知识库，也没有绑给运行`). "Ordinary upload" is what `upload_file` stores: `declared`, by a person, outside a personal space, `shareable` (`ordinaryUploaderOf` in `records/artifacts.ts`). `RecordArtifacts.#mayRead` does not let an administrator read it unless a run he may see binds it with the uploader's declaration (a row of `run_upload_declarations`: the run's visibility applies, a private member run to its runner alone), or the uploader's bytes are held in the team space, or a share names the record; the stored visibility, the dedupe key and the digest of the upload are as they were, so uploads made before the ruling read by the same rule. The answer to the reader who may not read it is the one for an upload he may not read (`SOURCE_NOT_PERMITTED`, the same for an administrator and another member); the neutral answer stays with the documents a base names and with what a private run bound. Operation captures (`client_captured`), the Hub's own uploads (a bed's observation, the copy held for the team) and what an administrator uploads for his own command keep the audience they were stored with. A result that cites such an upload while its run does not bind it is refused where every `src:` ground is checked against the run (`REFERENCE_UNRESOLVED`, `exact.ts`): the sentence says it is an upload only its uploader reads and that the next step is a new `start_run` binding it. Limits: an administrator's share of the record (`artifactShareKey`, B04) still opens it, as it did, but no command, page or tool creates such a share today; the lookup of the runs that bound an upload scans `run_upload_declarations` by artifact (no index on that column).

## `records verify --shape` (decision 206, model 97)

`circle-hub records verify --shape [--kind <run|submission|validation_result|claim|action|result_summary>] [--vault]` (`cli-admin.ts`, `records-shape.ts`): reads every stored record of the changed kinds through the record store (the boundary every reader uses, which converts the older ones), validates it against the current shape (`RunRecord`, `Submission`, `StoredValidationResult`, `Claim`, `ResultSummaryBody`; an older result summary counts as converted when its result can be read and its summary worked out again), and prints per kind how many records were read, converted, already current and refused, naming the first five refusals by record id, digest and reason. Read-only, no body content (a reason is a position and a kind of problem, never a value), and a non-zero exit code when anything is refused.

## `circle-hub upgrade` (2026-11-30)

`circle-hub upgrade --to <directory> [--wait <seconds>] [--node <path>] [--dry-run]` (`cli-upgrade.ts`; an administrator command
of the assembly module, so a test gives it the token store and `upgrade` overrides through `AdminCommandOptions`) upgrades the
instance of the data root to the release in `<directory>`: an unpacked release bundle (it has `bundle.json`), a release of this data root that is
built already (`releases/<id>`, or `current`, which as the argument `--to current` is the release in force of the data root and not a directory of that name here, that is `./current`; it has `release.json` and is used as it is, nothing is built), a git work tree (deployed at the
commit it is checked out at) or any other directory (copied, as `deploy --copy`). Eight steps, in this
order, one line each (`[n/8] <step>：…`); the first failure stops it and names the way back:

1. **Target**: its release id, whether the release is built already, the release in force, and the refusals that need no
   database: no deployment yet, an unfinished deploy or rollback (`releases/operation.json`), and a process that does not run the
   code of the target.
2. **Compiles and device jobs**: refused while a lease is held or a dispatch job has no final state (`activeCompilesInCluster`);
   `--wait <seconds>` waits that long first (`waitForActiveCompiles`). Nothing is built, stopped or backed up before this.
3. **Migrations**: the journal of the database against the migrations of the code that runs the command, which are the target's
   (`diagnoseRecordsSchema`): none pending, the versions pending, unknown (the database cannot be read) or refused (a migration the
   target does not know, which means the database is newer; a changed one; a gap).
4. **Backup** and 5. **switch**: the platform's `deploy` (stop, backup, switch `current`, migrate, start, health, record) with its
   own recovery: when a step fails it restores the backup, points `current` back, starts the previous release again and says so.
   The backup is taken at its place in the deploy, once the service is stopped, whether or not a migration is pending: the
   deploy's recovery and `rollback` restore it. So "backup when a migration is pending" holds, and a deployment without a backup,
   which `rollback` could not undo, is not offered (platform README, decision 13).
6. **Record shapes**: `verifyShapes`, which `records verify --shape` runs, over every stored record of the changed kinds.
7. **Packs**: the packs of the release whose version the Hub does not have, for a pack the Hub has in another version, with what they
   depend on and the Hub lacks (`planPackLoad`). A version the Hub has with other content is a refusal, a pack the Hub has in a higher
   version is not replaced, a pack the Hub never had is not added. They are published as one folder with `pack publish --stage`
   (every pack checked before the first is written, dependencies first), so the publication moves the installed skills, the
   executors and the resources as it always does; what it says is printed two spaces in under the step.
8. **Health**: the loopback health check, which names the release.

`--dry-run` prints the same eight lines as what each step would do and the refusals it would meet (the exit code is 1 when there is
one), and changes nothing: no release is built, no pack is loaded. Where the database is not at the schema of the target yet, the
packs are unknown (the records of the target cannot be opened before the migration), and it says so.

**The target's own code runs the command.** The shape check reads the older records through the code that has to read them
afterwards, and the packs are checked and published by the code that will run them, so a process of another release would answer
about the wrong code: it is refused (`冲突`), naming the command to run (`<bundle>/node/bin/node <bundle>/app/bin/circle-hub upgrade --to <bundle>`
for a bundle, as the installer runs `deploy --bundle`). **Nothing opens the records before the switch** when the database lacks a
migration: the records refuse to open on a database that is not at their schema. Only the journal is read (`diagnoseRecordsSchema`),
and the platform's own queries. The operator token is looked for before the switch (an absent one is refused then); whether it is the
token of an administrator is found out at step 7. A pack that cannot be loaded (another content under a version the Hub has, a missing
dependency) is found before the switch when the database can be read, and refuses the upgrade there.

**The way back.** Before the switch it is "nothing changed". Inside the deploy it is the deploy's own recovery. After the switch, a
step that fails (the shapes, the packs, the health) leaves the switch as it is, since the data already belongs to the new release, and
the error says: `circle-hub rollback` (back to the previous release, restoring the backup of this upgrade by name; what was written after
it is not kept), or the same `circle-hub upgrade --to …` again once the cause is removed. A target that is the release in force is not
switched again: the command then does steps 6 to 8 only, so it finishes an upgrade that stopped there and loads the packs of a release
that was deployed with `deploy` (`circle-hub upgrade --to current` from the installed command, whose code is the release in force); a second run loads nothing.

Not built: handing over to the target's `circle-hub` from another release (the command names it); unpacking a bundle that is still an archive
(`install.sh` does); the executors and the resources are moved by the publication, not by this command; the console does not run it (it
stops and starts the service that serves the console). `cli-upgrade.test.ts` runs the command in-process on a temporary PostgreSQL with the
platform's deploy driven against an in-memory host, with the real release plan, journal, shape check and pack publication; the system host
(launchd, systemd, a platform-managed cluster) is covered by the deploy's own tests.
