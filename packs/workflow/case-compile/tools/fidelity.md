# 场景保真审计

每份自动化用例交给 Hub 之前，都要有一次独立的场景保真判断：它有没有改掉原始用例的场景。编写模型不判自己写的计划，也不手写 `data.fidelity`。

## 流水线怎么做

`pipeline.ts` 在命令核验之后包内调用 `functions/fidelity-brief.ts`、`functions/fidelity-plumb.ts` 和 `functions/fidelity-apply.ts`，主代理不手动跑：

1. 简报与判断：算 `.brief.json` 简报并交 Plumb（`sequence` `@2400`，或使用者选择的 Jev）判断为 `.verdict.json`；计划未变时沿用已有判断，遇 503/413 不放行。
2. 独立盲审：Plumb 判不了（超题面上限或全落 `review` 区）时，用 `node '<技能目录>/tools/task-brief.ts' --role '保真核对' --case '<计划文件名>' --brief '<简报>' --out '<判断>' --task-file '<任务文件>'` 生成任务，派 `case-compile:compile-fidelity` 只读简报（不附编写理由、设备输出、手册或期望结论）写判断。
3. 并入计划：`data.fidelity` 写入 `ready` 与摘要；判为 `changed` 或 `unrealized` 的回到编写重写，再重新核对。

## Plumb 题面超 2400 token 与 Jev 方式

- Plumb 一次最多读 2400 个估算 token（当前作者步骤 + 候选命令块 + 豁免依据），不在命令块中间截断；超限时先裁早先步骤，再把重复长字面量（>=32 字符）折叠为 `«L1»`、`«L2»` 对照表，仍超则整条转独立盲审（不覆盖已有同名盲审 `.verdict.json`）。
- 选 `--judge jev` 时按步骤发往 TypeSafe（`jev-choice@fidelity-v1`），预算 `32768` 估算 token；所有回答都属未确认参考、全部落 `review` 并存 `*.jev-review.json` 交独立盲审（拒答步记录 `jev_no_opinion` 转盲审），已答题目以摘要留在 `jev-audit.answers.jsonl` 避免重复计费。

## 判断规则

- `.brief.json` 的 `mechanical.exemptions` 仅在来源可验证的 `added_precondition` 与配对 `cleanup:true` 下豁免；反向“前置不存在/未配置”测试不折叠前置步骤，只有模型确认未改被测条件及反向场景才采用豁免，并列出 `author_step_refs` 或完整 `adapted_commands`。
- Hub 按同规则重算每步覆盖与合法性；场景含义仍来自模型、状态未确认。内部字段只给工具看，不放进使用者答复。
