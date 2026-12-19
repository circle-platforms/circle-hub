# Personal sync v1 capability vectors

Additive vectors for knowledge sync v1 (decision 137). The frozen v1 suite in `../v1/` is unchanged; nothing here alters
its bytes, identities or expected outcomes. The specification is `docs/protocols/knowledge-sync-v1.md`.

- `discovery.json` is the document circle-hub serves at `/.well-known/knowledge-sync` when reached as
  `https://192.0.2.10` (a documentation address, RFC 5737). It parses as `knowledge-sync-discovery@1`. The server's
  answer for another origin differs only in the origin of every URL.
- `discovery-components.json` is the same document for a Hub that hosts a component in its own process (D06 R[8]): the one additional member `components`, whose entries name the component and its MCP endpoint on the same origin. A Hub that hosts nothing serves `discovery.json` and no `components` member.
- `errors.json` holds error answers: a v1 answer without the new members, one with `detail` (capability
  `error-detail`), the purge refusal with `confirmation` (capability `purge-confirmation`) and an answer from a newer
  server with an unknown code and an unknown member, which a client must handle as a generic failure showing `detail`.
  `detail` is the registered explanation and next step of the code; timestamps are synthetic.

The discovery document also lists `first-sync-notice` and `share-single-item` (owner rulings on issue 141). Their
shapes are `personal-sync-state@1` (`never_synced`), `personal-sync-share@1` and `personal-sync-share-result@1` in
`contracts/generated/schemas/`.

- `share.json` holds single-item shares (`POST /share`) of the frozen objects of `../v1/exchange.json`: `merged`, a
  verified entry with its quotation bytes, source revision and chunk; `repeat`, the identical request and the same
  answer; `rejected`, an entry whose quotation is not in its source (`SHARE_QUOTE_MISMATCH`). Each case has its
  `request_identity`, the `request` member of the answer: SHA-256 of the RFC 8785 canonical JSON of
  `{"path": "/api/sync/v1/share", "request": <the whole request body>}` (specification section 15). The epoch,
  `record`, `team_root`, `reference` and `at` are synthetic.
- `state.json` holds a `personal-sync-state@1` with `never_synced: true` (capability `first-sync-notice`) and the same
  state from a server without the capability, where the member is absent.

`contracts/src/sync.test.ts` parses these vectors and recomputes the share identities; `hub/server/sync-discovery.test.ts`
compares `discovery.json` with the server's own document and serves it over HTTP; `tests/acceptance/49-personal-sync.test.ts`
sends the share requests to a Hub with the account's own epoch and compares the answers. These vectors establish shapes, not authorization or a deployment.
