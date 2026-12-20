# circle-hub 文档

这是 GitHub 上 `docs/` 的索引页；站点首页从 [index.md](index.md) 开始。

## 组件与开发者指南

- [组件开发指南总览](components/README.md)：平台 9 大组件架构、`hub/*` 包边界映射与通用贯穿示例：
  - [1. MCP 协议网关与核心六工具](components/01-mcp-gateway.md)
  - [2. 任务包体系](components/02-pack-system.md)
  - [3. 运行引擎与状态机](components/03-runs-and-state.md)
  - [4. 规则沙箱与确定性检查](components/04-rules-sandbox.md)
  - [5. 内容寻址引用与原句验证](components/05-refs-and-quotes.md)
  - [6. 版本化知识树与同步](components/06-knowledge-tree.md)
  - [7. 只读连接器与凭据保险箱](components/07-connectors-and-vault.md)
  - [8. 分布式租约与任务派发](components/08-leases-and-dispatch.md)
  - [9. 托管扩展组件、记录账本与运维底座](components/09-hosted-components-and-records.md)
- [改一个工作流或 skill 怎么做](edit-pack.md)：升级版本号、重算 `pack.json` 摘要、`embeds` 联动同步及 `--stage` 发布流程。
- [设计](design/README.md)：[通用模型](design/generic-model.md)摘要与[对象标准：五要素检查单](design/object-standard.md)；英文在 [design/en](design/en/README.md)。设计的权威是 [contracts/model.json](https://github.com/circle-platforms/circle-hub/blob/main/contracts/model.json)。
- [同步协议 v1](protocols/knowledge-sync-v1.md)：个人知识与记忆同步的中立规范（英文规范；[中文概述](protocols/knowledge-sync-v1.zh-CN.md)）。

## 部署与操作手册

- [十分钟上手](quickstart.md)（[English](quickstart.en.md)）：从零初始化 → 一份部署定义 `apply` → 连接 MCP 客户端 → 首次运行。
- [管理员手册](admin-guide.md)：建用户与分团队权限、发布并生效通用 skill/工作流、登记测试环境及基线、升级和降级边界。
- [用户手册](member-guide.md)：首次登录改密、接入 MCP 客户端、查看可用能力、占用共享环境与运行工作流。
- [重置和重建](reset.md)：处理“需要重建”状态、按范围清理或初始化数据目录、保留配置重建与保留 `keys/`/`vault/` 的说明。
- [Linux 单机迁移与运行](hub-linux-deploy.md)：将 Hub 迁移到 Linux 主机并用 `systemd` 托管运行。
- [兼容矩阵](compatibility.md)（[English](compatibility.en.md)）：版本线、支持平台与配置键兼容历史。

## 架构与演进记录

- [Hub r4 架构](hub-r4-architecture.md)：内部包归属与工程约定简报。
- [Hub r4 进度](hub-r4-progress.md)：早期里程碑阶段记录与所有者已定决策台账。
