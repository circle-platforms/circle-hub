---
name: case-fidelity
description: 用于独立核对自动化用例（人写或工具生成）是否完整保留原始用例场景：构造带前置豁免依据的盲审简报、在长度预算内渲染核对题面，并校验独立审计子代理或模型返回的判断结构。
---

# 场景保真核对（`scenario-fidelity-brief@2`，不调用模型、只读输入、新建 `0600` 输出）
- `node '<技能目录>/tools/fidelity-audit.ts' brief --original '<原始用例JSON>' --plan '<自动化用例JSON>' --out '<简报JSON>'`：生成含 `literal_lengths` 与 `mechanical.exemptions` 的盲审简报。
- `node '<技能目录>/tools/fidelity-audit.ts' check --file '<判断JSON>' --brief '<简报JSON>'`：校验判断字段、`brief_sha256`、步骤覆盖与结构化 `rows`。
