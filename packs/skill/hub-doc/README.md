# hub-doc

Built-in generic documentation skill bundled by Circle Hub (`hub/server/bundled-skills.ts`).

- **Home (C01)**: `method`
- **Ownership (C02)**: generic (`skill`), containing no product-specific, customer-specific, or live infrastructure values (examples use RFC 5737 documentation IPv4 ranges `192.0.2.0/24` only).
- **Discovery**: Listed for every authenticated MCP caller by `list_task_packs` (`pack_id: "hub-doc"`) and read via `get_nodes({ pack: "hub-doc", file })` across `SKILL.md` and `references/*.md`.

## Files

- `SKILL.md`: Diátaxis entry router and strict grounding/no-fabrication instructions (`<= 500` lines).
- `references/setup-members-and-platforms.md`: Member/admin onboarding, teams & authorization boundaries, business-system integration, connection verification, and HTTP 403 vs Hub assignment diagnostics.
- `references/automation-platform-guide.md`: Automation test platform setup (`bed-topology`, `bed-install-profile`, executors), booking (`test-bed`), build installation (`bed-install`), sharing, `force_release`, and device fault escalation.
- `references/env-build-guide.md`: From-scratch testbed build guide — jump-host prerequisites (OS/tools, internal network reachability, online vs offline `scp` branch), topology wiring, RFC 5737 IP/subnet/gateway/reserved-range planning, and heterogeneous device/license compilation feasibility evaluation.

## Verification

```sh
node packs/skill/hub-doc/api.ts check
node --test packs/skill/hub-doc/pack.test.ts
```

Re-sign `pack.json` after any edit to `SKILL.md`, `skill.json`, or `references/*.md`:

```sh
node packs/skill/hub-doc/api.ts sign
```
