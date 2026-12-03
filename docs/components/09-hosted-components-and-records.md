---
title: 9. 托管扩展组件、记录账本与运维底座
parent: 组件开发指南
nav_order: 9
---

# 9. 托管扩展组件、记录账本与运维底座

> 核心源码入口：[`hub/server/assemble/components.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/server/assemble/components.ts) · 账本与迁移：[`hub/records/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/records/api.ts) · 环境变量守卫：[`hub/config/index.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/config/index.ts) · 运行状况与遥测：[`hub/health/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/health/api.ts)、[`hub/telemetry/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/telemetry/api.ts) · 平台运维：[`hub/platform/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/platform/api.ts)

除了主网关 `/mcp` 上的通用六工具与 `packs/` 任务包外，开发者有时需要向代理暴露具有领域专属工具面的 MCP 服务（比如直接管理一套自动化平台或硬件池资源）。Hub 允许在主进程内托管**通用扩展组件**，整套状态落地于追加式不可变账本之上，并自带单机全生命周期运维工具。

---

## 一、进程内托管扩展组件（`/components/<id>/mcp`）

依据通用模型 `D06 R[8]`（决定 201），Hub 可以在自身服务器进程内启动并托管扩展组件，它们共享 `records`、`leases` 和 `dispatch` 底座，但协议面严格隔离：

1. **独立挂载路径**：每个扩展组件暴露为标准 MCP 端点 **`/components/<id>/mcp`**，拥有自己的工具集合，**绝不能混入 `/mcp` 主网关的六个核心工具之中**。
2. **唯一的组装边界**：[`hub/server/assemble/components.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/server/assemble/components.ts) 是整个核心代码树里唯一允许声明已安装托管组件列表（`INSTALLED_COMPONENTS`）的地方（例如仓库内置的 [`packs/system/automation-platform/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/packs/system/automation-platform/api.ts)）。`hub/server` 本体只通过接口启动清单上的工厂。
3. **最小运行时授权（`RunGrant`）**：如果组件需要代表成员发起特定 Hub 工作流运行，它必须在导出声明里明示 `grant`；未声明 `grant` 的组件只能拿到一个空运行端口（`createComponentRuns`），无法越权触发任何其他工作流。
4. **容错与可发现性**：`startComponents` 顺序启动各个组件，单个组件启动失败只会写入操作员日志并保留 Hub 主体照常服务；客户端可通过服务端发现文档发现可用组件，管理员可在控制台「组件」页或终端查看状态：

```bash
./bin/circle-hub component list
```

---

## 二、追加式记录账本与模式迁移（`hub/records`）

Hub 的全部运行、提交、受理结论、知识树移动与操作动作都不走“原地 UPDATE 覆盖”，而是以**追加式账本（`records`）**持久化：

- **规范 JSON 与摘要（`canonicalBytes` / `recordDigest`）**：所有记录体在入库前先序列化为 **RFC 8785 Canonical JSON**，再计算 SHA-256 摘要作为内容寻址键（`rec:<sha256>`）。历史结果永久不可篡改。
- **少数受控可变指针的并发锁**：只有账户/团队、哈希令牌、Vault 密钥与知识树当前根指针是可变的，并且全部通过比较并交换（CAS）与唯一约束防止并发覆写失真。
- **只增不改的数据库迁移**：[`MIGRATIONS`](https://github.com/circle-platforms/circle-hub/blob/main/hub/records/api.ts#L9) 目前包含整合并巩固后的基线迁移（`version: 1`）。已经应用的迁移永远不可改动字节或校检和，未来所有表结构演化只能在基线后追加新的带摘要校验和迁移记录。

---

## 三、配置守卫、可观测性与平台运维底座

在将自己开发的任务包或组件投入长期持久部署前，需要了解下面几项平台级保障设施：

| 模块 | 核心职责 | 开发者 / 运维常用检查与命令 |
|---|---|---|
| **`hub/config`** | 集中解析 `CIRCLE_HUB_*` 配置并强制运行前守卫 | 通过 `assertNoRetiredEnvironment` 拦截残留的已退役前身环境变量（见过时变量退场规则）；支持校验绑定主机与上游代理配置 |
| **`hub/health`** | 独立只读健康状态采集（与业务库连接池隔离） | 采样进程内存、GC 停顿、PostgreSQL 状态、事件循环延迟、沙箱耗时与进行中请求计数（不入 `records` 账本，默认保留 14 天） |
| **`hub/telemetry`** | 全链路跨度追踪与执行耗时统计（`TraceWriter`） | 按 `mcp`、`console`、`sync`、`background`、`cli` 入口分类统计 `span` / `evaluator` / `guardrail` 等操作耗时，支撑控制台性能分析与排障 |
| **`hub/platform`** | 数据目录布局、`<数据根>/keys` 密钥文件（macOS & Linux 通用）、自带 TLS 与备份发布 | 支持 `./bin/circle-hub tls`、数据库备份恢复校验（`createBackup` / `restoreBackup`）、服务托管（launchd / systemd）以及无停机发布切换与回归演练 |

### 快速运维与开发自检常用命令清单

```bash
# 查看已安装的托管扩展组件
./bin/circle-hub component list

# 启动前验证全仓库架构依赖边界、合约同步与文档规范
npm run typecheck
npm run verify:contracts
npm run test:docs

# 单包 / 单模块精准回归（不触及无关慢测试）
node --test "packs/workflow/<你的包ID>/**/*.test.ts"
node --test "hub/server/**/*.test.ts"
```

---

**返回总览**：[组件开发指南总览](README.md) · **继续阅读**：[改一个工作流或技能怎么做](../edit-pack.md) · [十分钟上手](../quickstart.md)
