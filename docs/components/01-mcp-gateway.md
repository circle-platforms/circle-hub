---
title: 1. MCP 协议网关与核心六工具
parent: 组件开发指南
nav_order: 1
---

# 1. MCP 协议网关与核心六工具

> 核心源码入口：[`hub/server/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/server/api.ts) · 协议枚举与错误码：[`contracts/generated/protocol.ts`](https://github.com/circle-platforms/circle-hub/blob/main/contracts/generated/protocol.ts)

Hub 的主交互面是一个标准 **Streamable HTTP MCP 服务器**（默认路径 `/mcp`，使用 Bearer 令牌鉴权）。任何符合 MCP 规范的客户端或编码代理连上之后，看到的永远只有**六个固定核心工具**——不因任务包增加而膨胀主协议面，所有领域动作通过 `pack` 参数路由到对应任务包。

---

## 一、连接方式与鉴权模型

1. **Streamable HTTP 传输**：客户端配置 `type: "http"` 指向 `https://<Hub主机>/mcp`（本机实验可用 `http://127.0.0.1:7420/mcp`；内网跨机推荐开启 `circle-hub tls` 内置 HTTPS）。
2. **授权获取令牌**：
   - 标准 MCP 客户端通过 OAuth 浏览器授权码 + 设备码流登录 Hub 控制台并签发长期客户端凭证；
   - CLI / 脚本或暂不支持 OAuth 发现的客户端由管理员签发个人访问令牌（`Bearer ${secret:CIRCLE_HUB_TOKEN}`）。
3. **短期工作流令牌（`client_token`）与 `/local-tools/*`**：  
   当任务包在本地附带 CLI 自检或产物构建工具时，`start_run` 响应会下发随账号同权、默认有效期 12 小时的短期 `client_token`，以及 `local_tools` 清单与摘要；客户端从 `/local-tools/*` 下载并用 `circle-hub local-tools verify` 核对 SHA-256 后本地执行。

---

## 二、六个标准工具职责一览

| 工具名 | 读写性质 | 核心职责 | 关键入参 / 返回字段 |
|---|---|---|---|
| **`list_task_packs`** | 只读 | 发现当前账号有权使用的全部工作流和 skill（`workflow`、`skill`），连同 `member_capabilities`（这个账号能用的工作流、skill、业务系统和测试环境），以及本机需安装的 `local_tools` | 可选 `pack_id` 筛选；返回各包 `pack: "<id>@<ver>"`、`digest`、`inputs`、参数模式与公开租约占用 |
| **`upload_file`** | 写原件 | 把本地文件的原始字节传入 Hub 内容寻址存储，仅计算并绑定 `src:<sha256>`，绝不修改原件字节；能识别的格式附结构摘要 | `file_path`（文件内容的 base64；会自己发送文件的客户端在这里收本地路径，由客户端换成内容）、`name`、`media_type` 等；返回 `reference: "src:<sha256>"`、`sha256`、`size`、`media_type`、`structure` |
| **`start_run`** | 写运行 | 锁定当前知识树根与冻结合约/输入快照，发起一次新的任务包运行（如果是无提交型的纯事实工作流，开运行即计算结果） | `pack`、`inputs`（每个槽位写 `{ "reference": "src:…" }`、`{ "external": "系统:类型:编号" }` 或 `{ "run": "run_…" }`）、可选 `parameters`、`predecessor`；返回 `run`（`run.run` 是运行编号）、冻结范围、简报、`client_token` |
| **`get_nodes`** | 只读 | 读取锁定知识树节点（`tree:`）、运行已存结果与提交记录（`rec:`）、原文片段（`src:`）或任务包规程 `SKILL.md`；不带运行时还能按词搜索知识；条目过多时支持分页续读 | `reference` / `pack` / `paths`（可以一次写多条）/ `search`（和 `paths` 一起用时只搜这些路径）/ 分页游标；返回节点内容与下一跳路径，没有读到的路径和没有搜到的范围写在 `warnings` 里 |
| **`resolve_reference`** | 只读预览 | 在提交前**预览**一条命令、一句引文或一条引用解析到哪里；引文逐字比对（附诊断标注“这是预览，不是证据”） | `run` 或 `root`（只给一个）、`text`（要检查的原话）、可选 `expect`（`text` 是哪一种：`command`、`quotation` 或 `reference`）；返回 `resolution`（`resolved`、`ambiguous` 或 `unresolved`）和 `references` |
| **`submit_result`** | 写提交 | 客户端按条目提交结构化声明；Hub 在服务端边界对全部引用和规则函数**重新计算**，给出受理回执、交付分区与终态 | `run`、`model_identity`、`items`；返回 `acceptance`、`record`（`rec:<sha256>`）、`result`（其中有 `partitions`、`rounds`） |

> **关键设计约束**：`resolve_reference` 返回的只是给模型参考的预览，不能拿来伪装为已校验结果；只有 `submit_result` 在 Hub 边界完整重算全部确定性函数并通过之后，才会签发不可篡改的 `rec:` 回执。

---

## 三、Demo 交互时序：用六工具跑通变更规程编译

下面的时序展示了客户端代理如何仅靠这 6 个工具，完成“变更需求单 → 意图规整 → 变更规程编译”全过程：

```mermaid
sequenceDiagram
  autonumber
  participant A as MCP Client (Agent)
  participant H as Hub /mcp Gateway
  participant S as Rules Sandbox & Store

  A->>H: list_task_packs()
  H-->>A: spec-normalize@1.2.0, runbook-compile@2.1.0, local_tools 摘要
  A->>H: upload_file(name="change-spec.json", file_path=文件内容的 base64)
  H-->>A: src:1111...1111
  A->>H: start_run(pack="spec-normalize", inputs={subject: {reference: "src:1111...1111"}})
  H-->>A: run="run_norm_demo", items=[spec-1]
  A->>H: resolve_reference(run="run_norm_demo", text="添加 HTTPS 监听", expect="quotation")
  H-->>A: resolved (preview), src:1111...1111/json@1/steps/0
  A->>H: submit_result(run="run_norm_demo", items=[...])
  H->>S: 重算规则 + 校验 quote@1
  H-->>A: acceptance="accepted", record="rec:2222...2222"

  A->>H: start_run(pack="runbook-compile", predecessor="run_norm_demo", ...)
  H-->>A: run="run_compile_demo", locked tree root
  A->>H: get_nodes(reference="tree:3333...3333/commands/gateway/listener/https")
  H-->>A: 命令语法、参数约束与 TLS 前置手册节点
  A->>H: submit_result(run="run_compile_demo", model_identity=..., items=[...])
  H->>S: 重算命令树、地址重绑、因果边与独立审校约束
  H-->>A: acceptance="accepted", record="rec:4444...4444"
```

---

## 四、给客户端与包作者的开发注意事项

1. **关注 `submit_result` 的载荷粒度**：`submit_result` 要求严格匹配 `workflow.json` 定义的槽位 JSON Schema（非法格式直接返回 `SUBMISSION_SCHEMA_VIOLATION` 且不受理）。当单批编译包含多个复杂条目时，可在工作流开启 `incremental_submissions: true`，分条递交，避免单次工具调用 JSON 过大触发模型输出截断。
2. **主动处理 `resolve_reference` 分页与 `feeding_pending`**：知识树或大结果集可能一次只返回第一页，必须严格照返回里给出的续读指针或参考路径继续读取，禁止自己截断或臆测未读页内容。
3. **声明模型身份（`model_identity`）**：涉及评审或独立盲审的工作流依赖 `model_identity: { model_id, model_family_id }` 判定作者与复核者是否异构（如 `judge_not_author` 与 `model_family_declared`）；未显式声明时将无法通过独立性门禁。

---

**下一章**：[2. 任务包体系](02-pack-system.md) —— 如何从零创建 `workflow` / `skill` / `product` / `system` 四类任务包并签名发布。
