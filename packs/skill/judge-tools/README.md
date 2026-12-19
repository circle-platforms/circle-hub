# 统一判断 skill 包（judge-tools）

- `functions/modules/judgment/`：对齐 `hub/jev/api.ts` 的 `noul`/`choice`/`score` 与记录类型、`evaluateJudgments`（“未标定只作参考”硬门禁）及 `calibration.ts`（精确率、召回率、F1、macro-F1、Cohen's κ、混淆矩阵与 `excluded_unobserved`）。
- `functions/providers.ts`：`ScriptedJudgmentProvider`、`ModelJudgmentProvider`、`PlumbJudgmentProvider`、`JevJudgmentProvider`，经嵌入的 `run-tools/http-resilience` 共用退避与断路器。
- `tools/judgment.ts`：只读统计命令行；`pack.json` 契约见 `tables/*.schema.json` 与 `tools/judgment.cli.json`。
