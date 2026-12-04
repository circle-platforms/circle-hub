# hub-doc

Built-in generic documentation skill bundled by Circle Hub (`hub/server/bundled-skills.ts`).

- **Home (C01)**: `method`
- **Ownership (C02)**: generic (`skill`), containing no product-specific, customer-specific, or live infrastructure values (examples use RFC 5737 documentation IPv4 ranges `192.0.2.0/24` only).
- **Discovery**: Listed for every authenticated MCP caller by `list_task_packs` (`pack_id: "hub-doc"`) and read via `get_nodes({ pack: "hub-doc", file })` across `SKILL.md` and `references/*.md`.

## Files

- `SKILL.md`: Diátaxis entry router and strict grounding/no-fabrication instructions (`<= 500` lines).
- `references/setup-members-and-platforms.md`: Member/admin onboarding, teams & authorization boundaries, business-system integration, connection verification, and HTTP 403 vs Hub assignment diagnostics.
- `references/automation-platform-guide.md`: Automation test platform setup (`bed-topology`, `bed-install-profile`, executors), booking (`test-bed`), build installation (`bed-install`), sharing, `force_release`, and device fault escalation; and (section 7) the automation environment component the Hub itself hosts at `/components/automation-platform/mcp` (D06 R[8]): where it is, how its `bed/*` tools reach a session (Circle brings the entry in by itself once it is connected to the Hub; any other MCP client adds the component's address as one more MCP server entry, which signs in as the Hub's entry does), who may do what (anyone who may use an environment may force its release after the holder is shown), what it keeps in the Hub and what it does not read or write (devices), and that `resource add automation-platform` is only for an instance run elsewhere. `pack.test.ts` checks the section against the tool definitions of the component's code (names, count) so that a new tool cannot go unwritten.
- `references/env-build-guide.md`: From-scratch testbed build guide — jump-host prerequisites (OS/tools, internal network reachability, online vs offline `scp` branch), topology wiring, RFC 5737 IP/subnet/gateway/reserved-range planning, and heterogeneous device/license compilation feasibility evaluation.
- `references/authoring-packs.md`: Workflow and generic skill pack authoring guide (`05-6`) — Agent Skills `SKILL.md <= 500` lines, strict contract schemas (`pack@1`, `skill@1`, `workflow@1`, `requirements@1`, `checks@1`, `slots@1`), 5 call-error categories, sandbox pure-function allow-list (`SANDBOX_IMPORT_POLICY`), bundle dependency closure (`05-5`), version immutability & retirement (`05-2`), and local/Hub verification commands.
- `references/authoring-system-adapters.md`: Read-only `system@1` adapter & MCP `resources/*` authoring guide (`06-4`) — role isolation, read-only route allow-list (`POST` literal-path guard), `auth` (`none`/`static_header`/`login_token` + `D01 R[9]` single-attempt stop), `reads`/`B02 R[11]` redaction, MCP standard `resources/*` & HTTP `ETag`/`If-None-Match`/`If-Modified-Since`/304 conditional verification, `D05 R[3]` failure triage, minimal validated `system@1` example, and connection trial (`06-2`) workflow.

## Verification

```sh
node packs/skill/hub-doc/api.ts check
node --test packs/skill/hub-doc/pack.test.ts
```

Re-sign `pack.json` after any edit to `SKILL.md`, `skill.json`, or `references/*.md`:

```sh
node packs/skill/hub-doc/api.ts sign
```
