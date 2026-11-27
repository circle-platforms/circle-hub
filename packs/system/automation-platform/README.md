# automation-platform

Generic 5th platform (`system@1` system pack + Streamable HTTP MCP Server) for managing test beds (`06-1`, `09-2`, `09-4`, `11-2`, `11-3`, `11-4`, `13-2`, `14-1`–`14-3`, `09-3` collaboration).

- **Home (C01)**: `resource` (`system`)
- **Ownership (C02)**: generic (`system`), containing zero hardcoded products, commands, or live infrastructure addresses (`192.0.2.0/24` / loopback in examples and tests only).
- **Coexistence**: Leaves `packs/workflow/test-bed`, `packs/workflow/bed-install`, and `packs/system/build-site` intact until Hub Base 2 wiring.

## Components

1. **System pack (`system.json` + `functions/reads.ts`)**:
   - Role `automation-api` with Bearer `static_header` authentication (`access_token`) and `{ code, ok: [0], expired: [401], message }` envelope.
   - Argument-free `GET /automation/beds` for `verifySystemConnection` / `circle-hub resource add` reachability + credential probing, plus per-bed read `GET /automation/beds/{bed_id}`.
2. **MCP Server (`mcp-server.ts` + `store.ts`) — 10 Standard Tools**:
   - Read-only (`readOnlyHint: true`, `destructiveHint: false`): `bed/list`, `bed/match`, `bed/recheck`, `bed/precheck`.
   - Lifecycle (`readOnlyHint: false`, `destructiveHint: false`): `bed/register`, `bed/share`, `bed/acquire`, `bed/release`.
   - Destructive / Interactive confirmation (`destructiveHint: true`, `_meta['circle/requiresUserInteraction']: true`): `bed/force_release`, `bed/upgrade` (wired cleanly with `packs/system/version-server`).

## Verification

```sh
node packs/system/automation-platform/api.ts check
node --test packs/system/automation-platform/pack.test.ts
```
