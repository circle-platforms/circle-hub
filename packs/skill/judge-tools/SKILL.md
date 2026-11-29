---
name: judge-tools
description: 用于统一调用 Plumb、Jev 或模型判断器、强制执行未标定题型只作参考规则，以及按设备输出只读统计精确率、召回率、F1 与 Cohen's κ 时使用。
---

# 统一判断与标定统计（judgment）
只跑客户端侧，不代 Hub 调用模型。未标定题型（`calibrated !== true`）强制输出 `advisory_only: true` 与 `gate.action: "review"`；统计工具排除 `truncated`/`none`/`inconc`/`error` 等未观测条目后再计算指标：
`node '<技能目录>/tools/judgment.ts' calibrate --input '<记录JSON>'`
