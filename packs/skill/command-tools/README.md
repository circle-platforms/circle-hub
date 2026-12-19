# 命令工具通用 skill 包（command-tools）

- **教程与操作**：`node packs/skill/command-tools/tools/cmd-lookup.ts --run '<运行目录>'` 接 `--param '<命令词>'`（定义/同源手册窗/撤销命令/示例）、`--heads '<前缀>'`（命令头列表）或 `--check '<命令>'` / `--commands-file '<路径>'`（可选 `--json`，检查语法、`value_domains`、只读与撤销命令）。
- **参考与说明**：`functions/modules/command-check/` 经 `npm run gen:contracts` 同步工作流并升版重签；契约见 `tables/command-qa.{input,output}.schema.json` 与 `tools/cmd-lookup.cli.json`（`tool-cli@2`）；输出同时保留完整 `provenance_refs` 供 `resolve_reference` 复验，并提供剥离行内引用标签的 `member_text` 与 `evidence_status`（`found`/`not_in_manual`/`partial_search`），未命中时不要猜测编造；报错为 `类别词：事实。下一步。` 且不含调用方名称。
