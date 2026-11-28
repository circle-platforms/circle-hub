# automation-platform

Generic 5th platform (`system@1` system pack + Streamable HTTP MCP Server) for managing test beds (`06-1`, `09-2`, `09-4`, `11-2`, `11-3`, `11-4`, `13-2`, `14-1`–`14-3`, `09-3` collaboration).

- **Home (C01)**: `resource` (`system`)
- **Ownership (C02)**: generic (`system`), containing zero hardcoded products, commands, or live infrastructure addresses (`192.0.2.0/24` / loopback in examples and tests only).
- **Hub Integration (`hub-backing.ts`)**: `createHubTokenCallerResolver` authenticates each call from its Bearer token (never trusting `args.caller`); `createHubAutomationBacking` persists state in Hub PG `records`, shares per-device `bed/<bed_id>/<device>` leases with `packs/workflow/test-bed` via `LeaseService`, and enforces `DispatchService.activeLeaseJobs` before release.

## Components

1. **System pack (`system.json` + `functions/reads.ts`)**:
   - Role `automation-api` with Bearer `static_header` authentication (`access_token`) and `{ code, ok: [0], expired: [401], message }` envelope.
   - Argument-free `GET /automation/beds` for `verifySystemConnection` / `circle-hub resource add` reachability + credential probing, plus per-bed read `GET /automation/beds/{bed_id}`.
2. **MCP Server (`mcp-server.ts` + `store.ts`) — 13 Standard `bed/*` Tools** (caller resolved exclusively from HTTP Bearer token):
   - Read-only (`readOnlyHint: true`, `destructiveHint: false`): `bed/list`, `bed/match`, `bed/recheck`, `bed/precheck`.
   - Lifecycle (`readOnlyHint: false`, `destructiveHint: false`): `bed/register` (`_meta['circle/confirmationArguments']`: `['foreign_activity_confirmed', 'topology_diff_confirmed']`), `bed/share`, `bed/acquire` (`_meta['circle/confirmationArguments']`: `['allow_partial_cases']`), `bed/release`, `bed/repair`, `bed/onboarding_progress`.
   - Destructive / Interactive confirmation (`destructiveHint: true`, `_meta['circle/requiresUserInteraction']: true`): `bed/force_release`, `bed/clean`, `bed/upgrade` (wired cleanly with `packs/system/version-server`).

## Decisions and limits (S11-1, S11-7, S11-10)

- **Not read is not known (rule 9 of the precheck list).** An item that needs a function to read the devices with and has none, or whose reading fails, is reported unknown (`unknown_from_checker_error`, severity 严重问题, `human_action`): the check is not ready, the text says 环境未知 and names the item and what is missing, and nothing says clean. The items are: the four `auto_fix` items and the result channel (layer `pre_compile_19`), the scan of what the devices still hold (layer `pre_dispatch_bed_6`, `bed/clean`; at `pre_compile_19` it is made only when a function is given), the four workbook checks (layer `pre_dispatch_workbook_4`: a check the call says nothing about), and the jump host (what Circle read of it must come in the call). The functions are the component's own (`probe.check_residuals`, `auto_fix_checks`, `clear_residuals` and the rest, handed to the store in process); a JSON argument cannot carry one, so a component that is reached over MCP alone and was given none answers unknown for all of them. Nothing in the Hub gives the component these functions yet.
- **A clearing needs a disclosure the member has seen.** `bed/clean` clears only what is in the `approved_items` of the call, or in the last answer this same member got for this environment from `bed/precheck` or an unconfirmed `bed/clean` (what one member was told is never what another may clear on). A call that only says `confirmed` clears nothing and answers with the list to show. After the clearing the devices are read again; only a re-read that finds nothing is clean. `bed/precheck` and `bed/repair` take no claim of the user's agreement: leftovers are not ready until a clearing has read them gone.
- **Onboarding progress is the member's own.** One record for each member and environment name (`bed/onboarding_progress`; the Hub records index it by the pair). Another member who used the name first, or an administrator's `reset`, never touches it; there is no door to another member's record at all (a `reset` starts the caller's own record over).
- **Seen, not changed.** The five registered-data items of `pre_dispatch_bed_6` (built version, free address pool, interface addresses, rules match, rules identity) compare against what the call carries; with nothing to compare against they read as normal, which the story controls pin (`ready` without a `bed_probe`).

## Verification

```sh
node packs/system/automation-platform/api.ts check
node --test packs/system/automation-platform/*.test.ts
```
