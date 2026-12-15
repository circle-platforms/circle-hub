---
name: command-tools
description: Answer how to write a command from the locked command tree (--param/--heads), check syntax and parameter values, and derive the inverse. Also the embedded command check for a workflow above it. Local and read-only. Do not write a command and do not call an external system.
---

# Command tools and command questions (command-tools)
Read-only lookup on a frozen `<运行目录>` (`run.json` + `knowledge/nodes.jsonl`). By default keep the full `provenance_refs`, `tree:` and `src:` references so the Hub can check them again (`--json` also gives `member_text` with the inline reference noise removed, and `evidence_status: 'found' | 'not_in_manual' | 'partial_search'`). When neither the manual nor the command tree has it, say so: the current manual and command tree of `<版本>` do not say this (searched: `<范围>`). Do not guess or invent a command that is not in the command tree or the manual.
`node '<技能目录>/tools/cmd-lookup.ts' --run '<运行目录>' --param '<命令词>'`
`node '<技能目录>/tools/cmd-lookup.ts' --run '<运行目录>' --heads '<命令词前缀>'`
`node '<技能目录>/tools/cmd-lookup.ts' --run '<运行目录>' --check '<待核验命令>'`
`node '<技能目录>/tools/cmd-lookup.ts' --run '<运行目录>' --commands-file '<命令列表JSON>'`
