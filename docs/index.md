---
nav_order: 1
permalink: /
---

# Circle Hub 开发者与运维文档

**Circle Hub** 是一个面向 AI Agent 与编码客户端（如 [Circle](https://circle-platforms.github.io/circle/)、Claude Code 等 MCP 客户端）的**通用验证与任务编排平台**。

客户端侧的模型负责理解与生成内容；Hub 通过标准 MCP 协议（Streamable HTTP + Bearer 鉴权）在边界分发任务包、用确定性规则沙箱与原句验证检查提交结果、维护按产品线与版本锁定的内容寻址知识树，并将所有事实与判断完整记录于追加式账本中。Hub 本体不调用任何大模型，也不代模型生成内容。

---

## 按角色开始

### 1. 平台与任务包开发者

围绕平台 **9 个核心组件单元**扩展您自己的工作流、通用 skill、产品知识生产器、只读系统连接器或进程内托管组件：

| 想开发什么 | 先读 |
|---|---|
| 全局架构、源码包边界（`hub/*`）与“变更规程编译”贯穿示例 | [组件开发指南总览](components/README.md) |
| 对接 `/mcp` 核心六工具、`client_token` 与 `/local-tools/*` 本地工具 | [1. MCP 协议网关与核心六工具](components/01-mcp-gateway.md) |
| 设计并发布 `workflow` / `skill` / `product` / `system` 任务包 | [2. 任务包体系](components/02-pack-system.md) · [改一个工作流或 skill 怎么做](edit-pack.md) |
| 定义要求项（`requirements.json`）、四值终态、多阶段 `predecessor` 与独立盲审 | [3. 运行引擎与状态机](components/03-runs-and-state.md) |
| 编写零网络沙箱纯检查函数与表格解释器 | [4. 规则沙箱与确定性检查](components/04-rules-sandbox.md) |
| 实现 `src:` / `tree:` / `rec:` 寻址解析与 `quote@1` 原句防幻觉检查 | [5. 内容寻址引用与原句验证](components/05-refs-and-quotes.md) |
| 构建按产品与构建号锁定的知识树与实现跨端知识同步 | [6. 版本化知识树与同步](components/06-knowledge-tree.md) · [同步协议 v1](protocols/knowledge-sync-v1.md)（[中文概述](protocols/knowledge-sync-v1.zh-CN.md)） |
| 编写外部系统只读适配器与使用 Vault 注入凭据 | [7. 只读连接器与凭据保险箱](components/07-connectors-and-vault.md) |
| 管理共享环境互斥租约与外部执行器作业派发 | [8. 分布式租约与任务派发](components/08-leases-and-dispatch.md) |
| 在 `/components/<id>/mcp` 挂载托管扩展组件及操作账本与运维底座 | [9. 托管扩展组件、记录账本与运维底座](components/09-hosted-components-and-records.md) |
| 查看元模型与设计规范 | [通用模型](design/generic-model.md)（[English](design/en/generic-model.md)）· [对象标准检查单](design/object-standard.md) · [设计索引](design/README.md) |

### 2. 部署管理员与终端用户

| 想做什么 | 读 |
|---|---|
| 从零搭建 Hub、用部署定义 `apply` 并跑通首个工作流 | [十分钟上手](quickstart.md) · [English](quickstart.en.md) |
| 建用户、分团队权限、发布任务包、管资源与密钥、升降级 | [管理员手册](admin-guide.md) |
| 登录控制台、接入 Circle / MCP 客户端、占共享环境与运行工作流 | [用户手册](member-guide.md) |
| 跨机迁移并作为 Linux 系统级服务托管运行 | [Linux 单机迁移与运行](hub-linux-deploy.md) |
| 不兼容更新后重建、清理指定范围数据或保留配置重装 | [重置和重建](reset.md) |
| 查看跨仓库（circle / circle-hub / 外部包）版本与兼容约束 | [兼容矩阵](compatibility.md)（[English](compatibility.en.md)） |

---

## 相关仓库

- [circle-hub](https://github.com/circle-platforms/circle-hub)：Hub 服务端、组件装配、通用包接口与脚手架工具源码；
- [circle](https://circle-platforms.github.io/circle/)：独立运行的 MCP 客户端与代理宿主，以标准 MCP 服务器方式连接 Hub。
