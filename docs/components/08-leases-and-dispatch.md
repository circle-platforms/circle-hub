---
title: 8. 分布式租约与任务派发
parent: 组件开发指南
nav_order: 8
---

# 8. 分布式租约与任务派发

> 核心源码入口：[`hub/leases/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/leases/api.ts) · 派发与执行器注册：[`hub/dispatch/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/dispatch/api.ts)

当工作流不止步于纯静态文档校验，而是需要**占用一块独占沙箱环境、一台物理网关或一次有状态外部执行器作业**时，仅仅靠提交校验是不够的。`hub/leases` 与 `hub/dispatch` 协同解决三件并发系统的核心难题：**互斥占坑、状态基线就绪、外发结果核验**。

---

## 一、分层互斥租约（`LeaseService` / D04）

多个研发成员或代理同时在跑 `runbook-compile`，不能让两个人同时往同一个 `staging-01` 沙箱网关里灌配置。`hub/leases` 提供数据库支持的层级前缀互斥锁（例如 `sandbox/staging-01/gw0`、`sandbox/staging-01/ip/192.0.2.10`）：

1. **租约与运行谱系绑定**：在 Demo 的 `sandbox-lease` 工作流里调用 `start_run`（`action: "acquire"`）取得租约时，锁持有权绑在返回的运行号 `<lease_run>`（例如 `run_lease_demo`）及其通过 `predecessor` 延续的后继运行链上；其他用户的运行强行占用会收到 `LEASE_UNAVAILABLE`。
2. **显式生命周期（`lease_op`）**：支持 `acquire`（取得）、`extend`（续租，若设为固定期限到期则为 `LEASE_EXPIRED`）、`release`（正常释放）、`force_release`（仅资源登记主人可附原话理由强制释放）。
3. **围栏令牌防脑裂（`FENCING_STALE`）**：每次取得租约都会递增单调围栏令牌（Fencing Token）。当一个已经超时被释放的旧代理迟到地企图通过效果接口写入时，执行器侧比对落后令牌立即拒绝并返回 `FENCING_STALE`。
4. **本地取消 ≠ 远端停止**：在客户端按下 Ctrl+C 中断会话，绝不代表远端已经启动的派发作业停下；只要尚有未终态作业，Hub 会拒绝直接强释租约，要求先等待终态或由管理员通过 `circle-hub job status` / `job dispose` 处置。

---

## 二、执行器绑定与作业派发闭环（`DispatchService` / P11）

只有同时满足 **P11 R[3]** 放行条件、环境就绪核对与完整产出校验后，Hub 才会将变更包外发给执行器运行：

```mermaid
flowchart TD
  Lease["1. sandbox-lease 取得互斥租约"] --> Probe["2. 探针观测目标构建与基线就绪 (readEnvironmentReadiness)"]
  Probe --> Compile["3. runbook-compile 冻结 inventory / profile / contract 并受理"]
  Compile --> Gate{"4. 放行门禁检查 (policyAllows + 摘要一致性 + 租约匹配)"}
  Gate -- "缺基线/凭据未过/产物字节被改" --> Stop["拒绝派发: EFFECT_CONTENT_UNVERIFIED / 未就绪"]
  Gate -- "全部满足" --> Job["5. DispatchService 创建作业并等待回传"]
  Job --> Outcome["6. 记录 effect_outcome 与真实回显文本"]
```

### 包作者在接入执行型工作流时必须注意的四点：

1. **禁止盲信清单静态声明，以探针实测构建为准**：通过 [`readEnvironmentReadiness`](https://github.com/circle-platforms/circle-hub/blob/main/hub/dispatch/api.ts#L40) 与基线捕获（`captureText`），环境预订时会探测设备上正在运行的真实构建版本（如 `gw-os-2.4.0`）。如果只有清单未登记执行器或版本不符，应立即拒发。
2. **外发字节防篡改（`EFFECT_CONTENT_UNVERIFIED`）**：派发前 Hub 会再次校对实际外发的工作包/脚本字节与先前已核验受理的摘要一致；客户机本地私下改动哪怕一个字节，派发门禁直接拒收。
3. **诚实区分效果结局（`effect_outcome`）**：回传记录区分 `issued`（已发出）、`effective`（已生效）、`read_back_consistent`（已回读一致）、`read_back_mismatch`（内容不符）、`target_rejected`（目标拒绝）、`not_dispatched`（未发出）、`proven_not_executed`（已证明未执行）与 `unknown`（未知）。任何通讯超时造成的 `unknown` 都会保持隔离并挂人工处置，绝不伪装成成功或可重放安全操作。
4. **基线污染识别与自动清理前置**：对非只读命令，`dispatch` 与工作流可核对末尾 `cleanup: true` 清理步或依赖登记的沙箱自动恢复机制；若环境尚有未清理残留（`residueCaptureFact`），在就绪页明确阻断新作业进入。

---

**下一章**：[9. 托管扩展组件、记录账本与运维底座](09-hosted-components-and-records.md) —— 挂载进程内专属 MCP 扩展组件、了解不可变账本与单机运维命令行。
