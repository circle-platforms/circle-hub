# version-server

Generic read-only `system@1` version repository pack and MCP Server (`09-3` + Step 15).

- **Home (C01)**: `resource` (`system`) + `method` (generic upgrade orchestration & failure-protection protocol)
- **Ownership (C02)**: generic (`system`), containing zero product names, real hosts, or private commands (`192.0.2.0/24` / loopback in examples and tests only).
- **Coexistence**: Leaves `packs/system/build-site` and `packs/workflow/bed-install` intact for existing workflows and story tests.

## Components

1. **System pack (`system.json` + `functions/reads.ts`)**:
   - Role `version-server` with Bearer `static_header` authentication (`access_token`).
   - Argument-free `GET /version/index.xml` for `verifySystemConnection` / `circle-hub resource add` reachability + credential probing, plus line catalogs (`/version/lines/{line}/index.xml`), build metadata JSON (`/version/builds/{build}/meta.json`), and SHA-256 verified artifact downloads (`/version/artifacts/{file*}`).
2. **Streamable HTTP & embeddable MCP server (`mcp-server.ts` + `catalog.ts`)**:
   - Exposes read-only MCP tools `version/lookup_xml`, `version/get_artifact`, `version/estimate_upgrade` with `readOnlyHint: true`, `destructiveHint: false`.
   - `connectVersionServerMcpClient` provides a typed MCP client adapter over `StreamableHTTPClientTransport`.
3. **Device upgrade & failure-protection coordinator (`upgrade.ts`)**:
   - Always estimates & discloses `estimated_install_seconds` before flashing;
   - Blocks silent flashing behind `confirmed` in multi-version switching (`multi_version_switch: true`);
   - Halts on first failing stage returning `{ failed_step, failed_device, log_excerpt, recoverable_state }` and forbids claiming rollback to previous build unless `reboot_and_probe_version` actually observed it. Its `error_text` says where it stopped and that nothing was installed after it; whom to turn to is the caller's to add, because only the caller knows the owner of the environment.
   - Takes `confirmed` as given: whether it rests on what the member was told is the caller's to enforce (the environment component keeps what each member was told, for which devices and which build, and passes `confirmed` only after that).

## Verification

```sh
node packs/system/version-server/api.ts check
node --test packs/system/version-server/pack.test.ts
```
