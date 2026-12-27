---
title: 5. 内容寻址引用与原句核验
parent: 组件开发指南
nav_order: 5
---

# 5. 内容寻址引用与原句核验

> 核心源码入口：[`hub/refs/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/refs/api.ts)

在传统 AI 编排里，模型总结出“我按照文档做了某事”或“需求写了返回 200”，后端根本无从核实模型是不是读错了行、甚至凭空捏造了一段规则。Hub 通过 **`hub/refs`** 建立了一套严格的内容寻址引用（Reference）与逐字引文核验（`quote@1`）机制：**任何精确值、结论依据或前置约束，都必须锚定到不可变的摘要指针与原文片段。**

---

## 一、三类标准引用格式（B03）

Hub 协议只承认以内容哈希为根的三大类引用字符串，所有语法解析与标准化均由 [`parseReference` / `formatReference`](https://github.com/circle-platforms/circle-hub/blob/main/hub/refs/api.ts#L8-L10) 完成：

| 引用前缀 | 指代对象 | 典型语法示例（含片段选择器） |
|---|---|---|
| **`src:`** | 用户上传或连接器采集的**原始文件**及其解析片段 | `src:1111111111111111111111111111111111111111111111111111111111111111/json@1/steps/1` |
| **`tree:`** | 按产品与构建锁定的**知识树节点**，可选用 `@<条目SHA-256>` 精确锁定某一条目 | `tree:3333333333333333333333333333333333333333333333333333333333333333/manual/edge-gateway/tls-setup@5555555555555555555555555555555555555555555555555555555555555555` |
| **`rec:`** | Hub 追加式账本里的一条**历史记录**，可用 RFC 6901 JSON Pointer 取子字段 | `rec:2222222222222222222222222222222222222222222222222222222222222222#/items/0/fields/normalized` |

### 为什么强制要求 `<parser>@<version>`？

观察 `src:<sha256>/json@1/steps/1`：同样的原始文件字节，用 `text@1` 按纯文本行号切割，与用 `json@1` 按语义路径索引，定位含义截然不同。把解析器 ID 和版本号直接编码进引用 URI 里，就能确保哪怕半年后重新审计历史记录，Hub 照样能还原出一模一样的片段字节，绝不漂移。

---

## 二、确定性解析器与 `resolve_reference`

`hub/refs` 内置了零 AI 参与的确定性解析器注册表（[`createDefaultRegistry`](https://github.com/circle-platforms/circle-hub/blob/main/hub/refs/api.ts#L50) 等），并在通用 skill包里提供更多专用格式解析器（如结构化标记语言、压缩容器归档等）：

- **解析状态（`resolution` 轴）**：任何时候调用 [`resolveReference`](https://github.com/circle-platforms/circle-hub/blob/main/hub/refs/api.ts#L57) 只会得到三个明确状态之一：
  1. `resolved`：唯一命中所指片段；
  2. `ambiguous`：在允许模糊定位的写法下匹配到多处（返回 `REFERENCE_AMBIGUOUS`，要求调用方精确指定路径）；
  3. `unresolved`：格式不合式、原件缺失、或不在本次运行绑定集合里（返回 `REFERENCE_UNRESOLVED` / `not_bound`）。
- **大小与安全守卫**：解析器自带 `ParseLimits` 与 ZIP-bomb / 深层嵌套拦截，超大文件会被安全拒收或标记 `too_large` / `retain_only`（防止 OOM）。

---

## 三、用 `quote@1` 杜绝幻觉：逐字原句核验

模型在提交计划或声明结论时，光给一个 `reference` 还不够——如果模型给了真引用却故意瞎编旁边说明文字（`text`），人工复核或后续复核就会被误导。因此 Hub 在边界上对每个 `{ reference, text }` 组合运行 [`verifyQuote`](https://github.com/circle-platforms/circle-hub/blob/main/hub/refs/api.ts#L57) 与 `quote@1`：

- 提交前，代理先调 MCP 工具 `resolve_reference`，把 `{ run: "<运行编号>", text: "<引文原话>", expect: "quotation" }` 发给 Hub 预览，返回结果列出这句话逐字出现在哪些片段。`expect` 只说明 `text` 是哪一种（`command`、`quotation` 或 `reference`），要检查的原话写在 `text` 里；
- 正式 `submit_result` 时，Hub **在边界上用冻结运行输入重跑一遍读取与空白归一化匹配**（[`quoteMatches`](https://github.com/circle-platforms/circle-hub/blob/main/hub/refs/api.ts#L54)）。只要实际提取出的片段原文与模型声称的 `quote.text` 对不上，立刻以 `QUOTE_MISMATCH` 拒收。

### Demo：在 `runbook-compile` 中挂载三重溯源引用

下面是一条符合 `runbook-compile` 规范的变更计划片段，演示一条“启用 HTTPS 监听”动作如何同时把需求原件、手册前置与下游断言串联成可核验的证据链：

```json
{
  "blocks": [
    {
      "id": "b_tls_host",
      "kind": "CONFIG",
      "call": { "object": "gw_0", "method": "cli_config", "args": ["tls profile \"vh_edge\" bind \"vs_pub\""], "keywords": {} }
    },
    {
      "id": "o_https_200",
      "kind": "OBSERVE_ASSERT",
      "call": { "object": "probe_a", "method": "exec", "args": ["curl -sk -o /dev/null -w '%{http_code}' https://192.0.2.10:443/"], "keywords": {} },
      "author_step_refs": ["s3"],
      "assertions": [
        {
          "id": "a_https_ok",
          "output": "o_https_200",
          "op": "found",
          "literal": "200",
          "expectation": "src:1111111111111111111111111111111111111111111111111111111111111111/json@1/steps/2/expected",
          "quote": {
            "reference": "src:1111111111111111111111111111111111111111111111111111111111111111/json@1/steps/2/expected",
            "text": "HTTPS 探测返回 200，原明文 HTTP 端口拒绝连接"
          }
        }
      ]
    }
  ],
  "block_context": {
    "preconditions": [
      {
        "id": "p_tls_profile",
        "state": "present",
        "for": "o_https_200",
        "established_by": ["b_tls_host"],
        "quote": {
          "reference": "tree:3333333333333333333333333333333333333333333333333333333333333333/manual/edge-gateway/tls-setup@5555555555555555555555555555555555555555555555555555555555555555",
          "text": "启用 HTTPS 监听前，必须先创建并绑定 TLS 配置档（tls profile）。"
        }
      }
    ]
  }
}
```

在这段提交里，没有任何“经验猜测”：
1. 需求期望有 `src:...` 逐字原句支撑；
2. 额外补充的 `b_tls_host` 前置步骤有版本化手册 `tree:...@<sha256>` 原文豁免（供独立盲审识别合法前置）；
3. 历史游标来自阶段 1 已验收的 `rec:...`，三者共同构成闭环可审计证据链。

---

**下一章**：[6. 版本化知识树与同步](06-knowledge-tree.md) —— 如何按产品线和构建版本号构建与同步供全团队使用的版本化知识树。
