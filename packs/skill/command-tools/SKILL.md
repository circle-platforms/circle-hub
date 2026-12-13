---
name: command-tools
description: 按锁定命令树解答命令写法（--param/--heads）、核对命令语法与参数取值并推出逆操作时使用，并供上层工作流内嵌命令核对模块；只做本地只读查证，不写命令、不调外部系统。
---

# 命令工具与命令问答（command-tools）
基于冻结 `<运行目录>`（`run.json` + `knowledge/nodes.jsonl`）只读查证：默认保留全量 `provenance_refs` / `tree:` / `src:` 引用供 Hub 复验（`--json` 提供剥离行内引用噪声的 `member_text` 及 `evidence_status: 'found' | 'not_in_manual' | 'partial_search'`）；全手册和命令树均未命中时必须如实回答“`<版本>` 的现有手册和命令树里没有写这个问题（已检索：`<范围>`）”，禁止猜测或编造未在命令树与手册中出现的命令。
`node '<技能目录>/tools/cmd-lookup.ts' --run '<运行目录>' --param '<命令词>'`
`node '<技能目录>/tools/cmd-lookup.ts' --run '<运行目录>' --heads '<命令词前缀>'`
`node '<技能目录>/tools/cmd-lookup.ts' --run '<运行目录>' --check '<待核验命令>'`
`node '<技能目录>/tools/cmd-lookup.ts' --run '<运行目录>' --commands-file '<命令列表JSON>'`

一次可重复或混用 `--param` 和 `--heads`，最多 8 项，按输入顺序返回。单查保留原有输出。多项默认只查冻结命令树，`--json` 返回逐项结果数组。整批最多 8,000 字符，容纳不了的结果会按位置标明省略。

核验命令时，在同一行重复 `--check` 最多 8 次，按输入顺序返回全部核验结果。也可单独用 `--commands-file` 读取命令列表。核验与查询分开调用。
