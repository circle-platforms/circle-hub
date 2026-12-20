---
title: 组件开发指南
permalink: /components/
nav_order: 2.5
has_children: true
---

# 组件开发指南

Circle Hub 是一个面向上层编码代理与 MCP 客户端（如 [Circle](https://circle-platforms.github.io/circle/)、Claude Code 等）的**通用验证与任务编排平台**。它的核心设计铁律只有一句话：**客户端侧的模型负责理解、推理与内容生成；Hub 在服务端边界只做确定性规则重算、原句核验、知识树锁定与只读记录留痕，从不调用任何模型，也从不替模型生成内容。**

本指南面向在 Hub 上研发**工作流包（Workflow）**、**通用 skill包（Skill）**、**产品知识包（Product）**、**只读系统适配器（System）**及**托管扩展组件（Component）**的开发者，按平台内 **9 个核心组件单元**展开说明，并给出 `hub/*` 核心包的源码入口。

---

## 一、平台总体架构

```mermaid
flowchart LR
  Client["MCP Client / Agent"] -->|"Streamable HTTP (/mcp)"| GW["1. MCP 网关 (hub/server)"]
  Client -->|"Domain MCP (/components/<id>/mcp)"| Comp["9. 托管扩展组件"]
  GW --> Packs["2. 任务包体系 (packs/*)"]
  GW --> Engine["3. 运行与状态引擎 (hub/runs, requests)"]
  Engine --> Sandbox["4. 规则沙箱 (hub/rules)"]
  Engine --> Refs["5. 引用与原句核验 (hub/refs)"]
  Engine --> KB["6. 版本化知识树 (hub/knowledge, jev)"]
  Engine --> Conn["7. 只读连接器与保险箱 (hub/connectors)"]
  Engine --> Lease["8. 分布式租约与派发 (hub/leases, dispatch)"]
  Sandbox --> Records["9. 追加式账本与存储 (hub/records, platform)"]
  Refs --> Records
  KB --> Records
  Conn --> Records
  Lease --> Records
```

Hub 内核（`hub/` 下 15 个 TypeScript 包，Node >= 24 直接以类型擦除运行）遵守严格的有向无环依赖边界（由 [`.github/checks/package-edges.json`](https://github.com/circle-platforms/circle-hub/blob/main/.github/checks/package-edges.json) 强制门禁，所有跨包调用必须走 `api.ts` 或 `hub/config/index.ts`）。核心内核**禁止出现任何特定产品名、命令名或业务流程词汇**——所有领域知识与研发流程均以“任务包”形式插拔扩展。

### 九大组件单元与源码映射

| 章节单元 | 核心职责 | 对应源码 / 合约入口 |
|---|---|---|
| [1. MCP 协议网关与核心六工具](01-mcp-gateway.md) | 外部 MCP 协议接入、六大标准工具、认证与 `/local-tools/*` 客户端工具分发 | [`hub/server/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/server/api.ts)、[`contracts/generated/protocol.ts`](https://github.com/circle-platforms/circle-hub/blob/main/contracts/generated/protocol.ts) |
| [2. 任务包体系](02-pack-system.md) | `workflow` / `skill` / `product` / `system` 四类包规范、清单签名、`embeds` 内嵌与发布 | [`contracts/src/pack.ts`](https://github.com/circle-platforms/circle-hub/blob/main/contracts/src/pack.ts)、[`tools/prepare-packs.ts`](https://github.com/circle-platforms/circle-hub/blob/main/tools/prepare-packs.ts) |
| [3. 运行引擎与状态机](03-runs-and-state.md) | 槽位校验、四值终态、分区交付、修复轮次、`predecessor` 流水线串联与异构模型独立复核 | [`hub/runs/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/runs/api.ts)、[`hub/requests/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/requests/api.ts) |
| [4. 规则沙箱与确定性检查](04-rules-sandbox.md) | 纯函数规则执行器、OS 级断网隔离（`sandbox-exec` / bubblewrap）、事实与判断分层 | [`hub/rules/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/rules/api.ts)、[`hub/telemetry/usage.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/telemetry/usage.ts) |
| [5. 内容寻址引用与原句核验](05-refs-and-quotes.md) | `src:` / `tree:` / `rec:` 寻址解析、确定性文档解析器、边界逐字核对（`quote@1`） | [`hub/refs/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/refs/api.ts) |
| [6. 版本化知识树与同步](06-knowledge-tree.md) | 按产品线与版本锁定的内容寻址知识树、公共空间与个人空间、运行时喂入与增量同步 | [`hub/knowledge/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/knowledge/api.ts)、[`hub/jev/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/jev/api.ts) |
| [7. 只读连接器与凭据保险箱](07-connectors-and-vault.md) | 外部系统只读路由白名单、D05 R[3] 失败语义中性化披露、Vault 主密钥与凭据替换 | [`hub/connectors/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/connectors/api.ts)、[`hub/records/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/records/api.ts) |
| [8. 分布式租约与任务派发](08-leases-and-dispatch.md) | 共享资源分层互斥锁、防僵死围栏令牌、作业派发队列与执行回执回传 | [`hub/leases/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/leases/api.ts)、[`hub/dispatch/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/dispatch/api.ts) |
| [9. 托管扩展组件、记录账本与运维底座](09-hosted-components-and-records.md) | 进程内 `/components/<id>/mcp` 组件挂载、RFC 8785 追加式账本、配置守护与单机运维 | [`hub/server/assemble/components.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/server/assemble/components.ts)、[`hub/platform/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/platform/api.ts) |

---

## 二、贯穿示例：基础设施变更规程编译（Runbook Compile）

为了把 9 个组件串成一条真实可感的开发路径，本系列文档统一使用**“把一份人工编写的网关变更说明，经 Hub 核验编译为可执行变更包”**作为贯穿 Demo：

1. **输入需求单（`change-spec.json`）**：开发者上传原始变更需求单，取得 `src:<sha256>` 内容寻址引用，或通过只读连接器 `ticket-tracker` 从外部工单系统拉取。
2. **第一阶段 `spec-normalize`（意图规整）**：代理把自然语言变更描述拆解为原子动作与预期状态，每句原话必须绑定回 `src:...` 引用，由 Hub 核对 `quote@1` 逐字一致后签发 `rec:<receipt>`。
3. **资源锁定与环境准备（`sandbox-lease`）**：运行前通过 `leases` 对共享预发沙箱 `staging-01` 加互斥锁，取得目标构建 `gw-os-2.4.0` 的真实清单（如把设计稿地址 `203.0.113.10` 映射为沙箱地址 `192.0.2.10`）。
4. **第二阶段 `runbook-compile`（规程编译）**：以 `predecessor` 衔接第一阶段运行，代理编写出包含配置块（`CONFIG`）、等待块（`SLEEP`）、核验块（`OBSERVE_ASSERT`）与清理块（`cleanup: true`）的变更计划；Hub 在沙箱内跑确定性规则（命令树合法性、地址范围、因果边完整性、前置手册引文、异构模型独立盲审 `independent_of`）。
5. **确定性产出（`runbook.bundle.json`）**：客户端拉取 Hub 签发的 `validation@1` 已受理回执，本地验证摘要一致后生成最终可执行变更包，并通过 `dispatch` 派发给预发沙箱执行器或供人工复核。

> 阅读建议：如果你想最快写一个可运行的任务包，按 **第 1 → 第 2 → 第 3 → 第 4 → 第 5 章** 顺序阅读；如果你重点关心知识库、外部系统对接、并发环境抢占或自建扩展组件，可以直接跳转到 **第 6～9 章**。
