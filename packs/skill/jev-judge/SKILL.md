---
name: jev-judge
description: 在集成者已在守卫里放行本工具的客户端主目录里，把一份材料和几道是非题、单选题或评分题交给 TypeSafe 的 Jev、拿回带概率的模型判断时使用；答案是模型判断、未确认，只作核对时的参考。把 Jev 作为判断器的工作流自带内嵌的同一个客户端，不需要装本技能，本技能也不代 Hub 调用模型。
---

# Jev 判断客户端
把一份材料（`state`）和几道题交给 TypeSafe 的 Jev，拿回带概率的`模型判断`；工作流自带`内嵌`的客户端（`jev-client`），`不需要装本技能`，命令行只给已在`守卫`放行的主目录用。Hub 不调用模型。

- 披露与范围：`status` 是 `未确认`、`decided_by` 是 `模型`、`model_version` 是模型名；`没有为任何用途校准过阈值`，只作核对参考、`不当作已核准的结论`。只发给固定地址 `https://api.typesafe.ai/v1/systemone`，`只有所有者允许的内容`（2026-11-23）能放进请求；密钥用 `/secrets JEV_API_KEY` 存，只从标准输入第一行传入。

```text
node '<技能目录>/tools/jev-judge.ts' ask --input '<请求JSON>' --out '<输出目录>' --key-stdin <<'EOF'
%JEV_API_KEY%
EOF
```

- 选项用 `--选项 值`（不用 `=`），`--model` 省略用 `jev-latest`，`--timeout-ms` 默认 30000（上限 600000），请求上限 32 MiB，输出到 `--out` 下 `answers.json` 与只含摘要/用量的 `audit.jsonl`（不覆盖已有文件）。
- 题型：`noul`（`criteria` 仅 `true`/`false`）、`choice`（1..255 非纯数字键）、`score`（2..10 等级）；请求或应答任一核对不通过即整份拒绝。仅 `429` 和 `529` 按 `Retry-After` 重发一次，`超时和连接中断的请求不重发`。
