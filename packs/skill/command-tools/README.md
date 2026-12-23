# 命令工具通用 skill 包（command-tools）

- **教程与操作**：`node packs/skill/command-tools/tools/cmd-lookup.ts --run '<运行目录>'` 接 `--param '<命令词>'`（定义/同源手册窗/撤销命令/示例）、`--heads '<前缀>'`（命令头列表）、`--node '<路径、名称或引用>'`（手册的一节）或 `--check '<命令>'` / `--commands-file '<路径>'`（可选 `--json`，检查语法、`value_domains`、只读与撤销命令）。
- **参考与说明**：`functions/modules/command-check/` 与 `functions/modules/plan-lowering/`（支持 `backend_server` 按 `service: { proto, port }` 唯一匹配后端接口、`expects[].op: "equals"` 透传，已声明但绑定失败的占位符不再重复报未声明）经 `npm run gen:contracts` 同步工作流并升版重签；契约见 `tables/command-qa.{input,output}.schema.json`、`functions/modules/plan-lowering/plan-ir.schema.json` 与 `tools/cmd-lookup.cli.json`（`tool-cli@2`）；输出同时保留完整 `provenance_refs` 供 `resolve_reference` 复验，并提供剥离行内引用标签的 `member_text` 与 `evidence_status`（`found`/`not_in_manual`/`partial_search`），未命中时不要猜测编造；报错为 `类别词：事实。下一步。` 且不含调用方名称。
- **计划下沉**：`same_subnet_as` 只使用测试环境接口已经标明的网段。服务地址要落在该主机某个接口的网段里，租约地址和参加这一关系的自定义字面地址要落在唯一的接口网段里。先选中的接口对不上时，改选另一块对得上的接口；关系反过来写，能选出的地址不变。没有这样的地址时拒绝，不把要求的网段抄到候选地址上。没有这层关系的自定义地址仍保留原值。作者写过的地址仍按原规则披露。脚本的程序和主机文件的内容可以放在计划旁边的文件里（`scripts[].name`、`file.from`），由读计划的工具先并入计划；下沉不读文件，计划里没有这些内容时逐处拒绝。

平铺计划的 `expects[].locator` 和分块计划的 `assertions[].locator` 用 `atom_id` 或 `reference` 指定引文来源。缺少定位对象时，计划检查按原数组位置逐项返回 `invalid_ir`，不能从断言文字或相邻步骤推断来源。
