---
title: 3. 运行引擎与状态机
parent: 组件开发指南
nav_order: 3
---

# 3. 运行引擎与状态机

> 核心源码入口：[`hub/runs/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/runs/api.ts) · 请求追踪与处置：[`hub/requests/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/requests/api.ts) · 词表生成文件：[`contracts/generated/vocabulary.ts`](https://github.com/circle-platforms/circle-hub/blob/main/contracts/generated/vocabulary.ts)

如果说包体系是静态扩展机制，**运行引擎（`hub/runs`）就是 Hub 的验证心脏**。无论上层业务多复杂，每一次运行都遵循同一套严格的状态机：输入冻结 → 条目拆分 → 模型提交 → 边界重算 → 分区与终态判定 →（可选）修复轮次与具名请求 → `validation@1` 回执留档。

---

## 一、核心设计铁律：未知保持未知（V01）

在传统 CI 或脚本引擎里，“脚本超时”、“缺输入”或“无法判定”经常被粗暴地降级成“不通过”或静默跳过。Hub 的运行引擎将**判定（`verdict`）**与**原因（`reason`）**严格分离：

- **`verdict` 只有五个闭集值**：`none`（未触发）、`pass`（通过）、`inconc`（未知 / 无结论）、`fail`（不通过）、`error`（检查出错）。
- **“未知”永远独立存在**：在 `runbook-compile` 中，如果在只做静态编排时未传入执行回传（`bundle_execution` 未绑定），对应要求项的 `status` 必须保持 `pending`、检查层 `verdict` 为 `inconc`、`reason` 为 `missing_input`；它绝不会被标为 `fail`，更不会因为“目前没测出问题”而放行成 `pass`。
- **只有明确规则证明才能产生 `pass` 或 `fail`**：任何靠外部系统读取失败、沙箱超时（`timeout`）或检查函数崩溃（`check_error`）结束的步骤，都会诚实留在 `inconc` 并附具名原因归类。

---

## 二、编排声明的三驾马车

一个可执行的工作流包，在 `workflow.json`、`requirements.json` 和 `slots.schema.json` 里写清全部运行契约。

### 1. `workflow.json`（输入槽位、参数与运行策略）

输入槽位必须按来源角色（`source_role`）标清角色，决定 Hub 在运行前怎样冻结并校验它们：

```json
{
  "schema": "workflow@1",
  "inputs": [
    {
      "slot": "subject",
      "role": "subject",
      "description": "规整前或经过上游规整的变更需求单原件（src:<sha256>）",
      "accepts": ["application/json", "text/markdown"],
      "required": true,
      "many": false
    },
    {
      "slot": "contract",
      "role": "expected",
      "description": "目标执行环境允许的函数合约命名文档",
      "accepts": ["doc:doc"],
      "required": true,
      "many": false,
      "executor_document": true
    },
    {
      "slot": "bundle_execution",
      "role": "artifact_under_verification",
      "description": "可选：已签发的变更包回传或沙箱执行记录；缺失时只完成静态计划核验",
      "accepts": ["application/json"],
      "required": false,
      "many": false
    }
  ],
  "incremental_submissions": true,
  "repair_rounds": { "max": 2 }
}
```

- **`incremental_submissions: true`**：强烈建议为多条目工作流开启增量提交，允许客户端分批递交已完成的条目，未交或需要返工的条目独立修复，不会因为某一条的格式小错牵连整批重吐。
- **`repair_rounds`**：控制同一运行号上允许打回修补（`submit_result` 重交取代）的最大次数；用尽后运行锁定，若要调整需以本运行为 `predecessor` 开新修订运行。

### 2. `requirements.json`（分层要求项与生产者角色）

每个条目都要接受一组要求项（Requirements）的验收；每条要求项声明自己接受谁的产出（`accepted_producer`）：

| `accepted_producer` | 含义 | 示例要求项（`runbook-compile`） |
|---|---|---|
| **`fact`** | 必须由确定性规则函数直接计算得出（`producer: "function"`） | `commands_known`（命令语法全在锁定知识树里）、`sandbox_addresses`（全部地址符合沙箱清单范围） |
| **`judgment`** | 模型提出判断，并在边界用 `quote@1` 核对所引依据是否存在且逐字一致 | `intent_mapped`（需求拆分声明与原文引文匹配） |
| **`independent_judgment`** | **独立复核**：必须由**不同作者模型且不同模型族**的另一个会话出具结论（`independent_of` 指向原产出要求项） | `scenario_kept`（盲审变更规程与作者变更意图语义等价，未偷改边界条件） |

```json
{
  "requirements": [
    {
      "key": "commands_known",
      "title": "网关命令语法与前置可查",
      "accepted_producer": "fact",
      "layers": ["static"],
      "required": true,
      "checks": [{ "id": "cmd_catalog", "tier": "blocking", "module": "functions/check-commands.ts" }]
    },
    {
      "key": "scenario_kept",
      "title": "变更意图保真独立核对",
      "accepted_producer": "independent_judgment",
      "independent_of": "plan",
      "layers": ["static"],
      "required": true,
      "checks": [{ "id": "fidelity", "tier": "blocking", "module": "functions/check-fidelity.ts" }]
    }
  ]
}
```

> **异构独立复核防作弊**：当 `independent_of` 声明某要求项必须独立复核时，Hub 运行引擎会比对主作者提交与复核提交携带的 `model_identity.model_family_id` 与会话标识。同会话或同模型家族自审一律被标为“独立性未知（`independence_unknown`）”，对应要求项保持未满足。

---

## 三、多阶段衔接：`predecessor` 与滞后绑定（Late Binding）

复杂研发场景往往不是“一把梭”跑完一个大提示词，而是拆成多个清晰阶段。在 Demo 流程中：

1. **阶段 1（`spec-normalize`）**：先跑通规整运行 `run_norm_demo`，为每个变更条目签发经 Hub 核对过原句引用的 `rec:<receipt>`；
2. **阶段 2（`runbook-compile`）**：调用 `start_run` 时传入 `"predecessor": "run_norm_demo"`。

通过 `predecessor`，阶段 2 自动继承或锁定：
- 上游冻结的 `subject` 原件与产物摘要（无需重传且保证上下游面对同一份字节）；
- **共享租约谱系**：同一个预订/锁定运行的后续 `predecessor` 子运行才有权读写对应受保护资源与执行派发通道；
- **滞后绑定（Late Inputs）**：当上游还在并行整理多个条目时，已受理通过的那几条重组记录可以通过 late 绑定机制先交由下游进入编写与验证，不必死等全量条目完成。

---

## 四、分区交付、具名请求与可复现产物构建

一次 `submit_result` 完成后，引擎为整次运行生成 `validation@1` 结构并保存为不可变 `rec:` 记录：

```mermaid
stateDiagram-v2
  [*] --> awaiting: start_run 创建运行
  awaiting --> accepted: 全部阻断项满足 / 已知缺口已挂请求
  awaiting --> rejected: 存在阻断性 fail 或轮次耗尽
  accepted --> quarantined: 发起外部效果且后果尚未确认
  rejected --> awaiting: repair_rounds 内重交修补 (submit_result)
  awaiting --> abandoned: 具名操作者放弃运行 (start_run predecessor 开新修订)
```

- **四大交付分区（`partitions`）**：`accepted`（已采纳）、`rejected`（已拒收）、`quarantined`（已隔离，通常用于外发效果待回读确认）、`pending`（待完成）。
- **具名请求（`hub/requests`）**：缺失非阻断输入或需要人工拍板时，引擎不猜不报错，而是签发一个带受众和截止时间的具名请求记录（如 `clarification` / `repair` / `disposition`）。
- **客户端确定性出件验证**：如 Demo 中的 `tools/generate-bundle.ts`，在本地读取从 Hub 拿到的 `run.json`、`result.json` 与 `submission.json` 时，第一件事就是重算 `sha256(canonicalJson(submission)) === result.submission` 且验证 `result.locks.pack` 与自身生成器版本严格一致，确保最终打包出来的 `runbook.bundle.json` 每一个字段都与 Hub 受理记录字节对齐、绝无篡改。

---

**下一章**：[4. 规则沙箱与确定性检查](04-rules-sandbox.md) —— 编写可以在沙箱里安全运行、零副作用、可测试的确定性检查纯函数。
