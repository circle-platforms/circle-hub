# 命令工具通用技能包（command-tools）

- **教程与操作**：`node packs/skill/command-tools/tools/cmd-lookup.ts --run '<运行目录>'` 接 `--param '<命令词>'`（定义/同源手册窗/逆操作/示例）、`--heads '<前缀>'`（命令头列表）或 `--check '<命令>'` / `--commands-file '<路径>'`（可选 `--json`，核对语法、`value_domains`、只读与逆操作）。
- **参考与说明**：`functions/modules/command-check/` 经 `npm run gen:contracts` 同步工作流并升版重签；契约见 `tables/command-qa.{input,output}.schema.json` 与 `tools/cmd-lookup.cli.json`（`tool-cli@2`）；双轨输出保留完整 `provenance_refs` 供 `resolve_reference` 复验，同时提供剥离行内引用标签的 `member_text` 与 `evidence_status`（`found`/`not_in_manual`/`partial_search`），未命中禁止猜测编造；报错为 `类别词：事实。下一步。` 且不含调用方名称。
- **计划下沉**：`same_subnet_as` 只使用测试环境接口已经标明的网段。服务地址要落在该主机某个接口的网段里，租约地址和参加这一关系的自定义字面地址要落在唯一的接口网段里。先选中的接口对不上时，改选另一块对得上的接口；关系反过来写，能选出的地址不变。没有这样的地址时拒绝，不把要求的网段抄到候选地址上。没有这层关系的自定义地址仍保留原值。作者写过的地址仍按原规则披露。
