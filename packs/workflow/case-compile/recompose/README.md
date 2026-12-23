# recompose

1.5.0 保留完整路径引文。未指名的分区和由脚本选择的身份在重组阶段只描述原文范围。会话引用、实际对象和服务登记由编写阶段按本次预订核对。原文含糊时保留缺项。已声明的执行范围仍优先，重组不能覆盖它。

case-compile 用例重组子包，副本由 `../testing/gen-recompose.ts` 生成、`../testing/stage-recompose.ts` stage：
- `tools/download-run.ts`：下载运行与锁定知识树（带 `run_reference` 时写 `references.json`）。
- `tools/check-record.ts`：用冻结下载离线自检 `record`、`full_set` 与 `data` 形状（`quote@1` 与未接线检查留在 `hub_checks.not_run`）。
- `tools/submit-records.ts`：交 `recompose-record@2`；`--partial yes` 留 `run.items` 全序并给未写条目填 `slots.record: []`（`W07 R[3]`）。
限制与测试：本地缺少 `catalog-entry@1` 过滤、产出者与实时租约，`bad('')` 在 `hubOutcomes` 转为 `check_error` 未知；测试：`node --test "packs/workflow/case-compile/recompose/**/*.test.ts"`。

## 工具

```sh
node --test "packs/workflow/case-compile/recompose/**/*.test.ts"
```

## 执行范围

投影的 `path_nodes` 从根到用例逐层保存节点选择器和原文。重组工具将它原样写入 `path`。明确声明的 `execution_context` 沿原路径继承，同一路径上的声明不一致时身份待核实。没有声明时，模型可用 `depth` 和 `quote` 引用原文中的范围，身份来自另一层时另写 `identity_depth`、`identity_quote`。身份没有依据时不产生可执行授权。多个执行部分用 `execution_parts` 分别引用原动作和各自的路径原文。核对引文只能证明来源，具体账号和权限仍要由执行器确认。

作者为整个分支写的话（写在用例之外、标为前置条件的叶子）放在分支下每条用例的 `branch_notes`：原话、引用、节点编号，和它写在路径的哪一层下面（`depth`，根为 0）。重组记录可以引用它。哪些叶子算，由 `mindmap-format` 的 `case-structure` 判断；没有这样的叶子时，条目里没有这一栏，摘要也不变。脚本编写运行的条目带同样的内容，编写、审核和失败分析从那里读到，重组记录不用重做。

### 命令的执行范围与词法

原句和改写命令按本次运行冻结的命令规则拆分词元、解析签名并核对命令身份。已知执行范围时使用该范围。没有可核实的范围时，只有全局与分区解析一致才采用结果。未声明词法的历史输入保持原有解析行为。签名有多个有效解释时保留未知。
