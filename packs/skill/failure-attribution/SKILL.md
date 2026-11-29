---
name: failure-attribution
description: 用于从设备输出与原始用例分析上机失败原因、确定性抽取语法拒绝（^）、执行拒绝原话、长名称字节数与异常步骤号，并核对独立失败分析子代理提交的原因分类与逐字引文。
---

# 上机失败归因分析（按「设备输出 + 用例」抽证据并核对 `attribution` 词表与逐字引文；模型结论恒为 `hypothesis`，只读输入、新建 `0600` 输出）
- 抽取语法拒绝（`^`）、执行拒绝、长名字符数（含 `final_dot`）及异常步骤：`node '<技能目录>/tools/attribute-failure.ts' extract --returns '<返回目录>' --item '<用例编号>' --markers '<失败标志JSON>' --out '<输出JSON>'` 或 `node '<技能目录>/tools/attribute-failure.ts' extract --session '<会话文件>' --log '<日志文件>' --out '<输出JSON>'`
- 对照返回目录或单份设备文本核对归因结论与逐字设备引文：`node '<技能目录>/tools/attribute-failure.ts' check --returns '<返回目录>' --item '<用例编号>' --notes '<说明JSON>'` 或 `node '<技能目录>/tools/attribute-failure.ts' check --device-text '<设备文本文件>' --item '<用例编号>' --notes '<说明JSON>'`
