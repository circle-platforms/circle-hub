---
name: command-tools
description: Look up command syntax and manual windows (--param/--heads), verify command grammar and parameter value domains, and derive undo commands from a locked command tree; also embedded by workflows. 查命令写法、检查命令语法与参数取值范围、查撤销命令时使用。
---

# Command Lookup & Verification (`command-tools`)

Read-only local lookup against a frozen `<run_dir>` (`run.json` + `knowledge/nodes.jsonl`). This skill doesn't write commands or call external systems.

## Terms
- **Locked command tree** (`knowledge/nodes.jsonl`): Frozen catalog and manual entries bound to one run root.
- **Quote-box header**: Each entry starts with `· Ref tree:<root>/<path>@<blob>  src <hex> line <a>-<b>` (with optional `when ...`), followed by verbatim manual or catalog text.
- **Evidence status** (`evidence_status`): `found`, `not_in_manual`, or `partial_search` in `--json` output alongside clean user-facing `member_text` and full `provenance_refs` for Hub verification.

## Commands
- Look up command definition, manual window, undo command, and examples:
  `node '<skill_dir>/tools/cmd-lookup.ts' --run '<run_dir>' --param '<command_words>'`
- List command heads under a prefix:
  `node '<skill_dir>/tools/cmd-lookup.ts' --run '<run_dir>' --heads '<command_prefix>'`
- Check one command or a JSON command list against the locked tree and `value_domains`:
  `node '<skill_dir>/tools/cmd-lookup.ts' --run '<run_dir>' --check '<command>'`
  `node '<skill_dir>/tools/cmd-lookup.ts' --run '<run_dir>' --commands-file '<commands_json>'`

## Zero-Hit Disclosure
If neither the locked manual nor the command tree covers the query, reply honestly using this Chinese template instead of guessing or fabricating commands:
<reply_template>
<版本> 的现有手册和命令树里没有写这个问题（已检索：<范围>）
</reply_template>
