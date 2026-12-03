---
title: 6. 版本化知识树与同步
parent: 组件开发指南
nav_order: 6
---

# 6. 版本化知识树与同步

> 核心源码入口：[`hub/knowledge/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/knowledge/api.ts) · 外部判定形状核验：[`hub/jev/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/jev/api.ts) · 同步协议：[`同步协议 v1（中文概述）`](../protocols/knowledge-sync-v1.zh-CN.md)

当多个代理在不同时间分析同一条产品线的不同构建版本时，如果把参考文档作为散装文件发给模型，很快就会出现“用 2.3 的手册命令去编 2.4 的变更脚本”的版本错配。Hub 的知识组件（**K01–K05**）把所有事实知识组织为**按「产品线 + 构建版本」锚定的 Merkle 内容寻址知识树**，每一次运行都在开局锁定单一 `root` 摘要。

---

## 一、三层结构与两类知识空间

1. **三层知识定位（`knowledge_layer`）**：
   - `tree`（树本身）：按固定分类路径组织的产品权威树（如 `/commands/<cmd>`、`/manual/<topic>`），由**产品包（`packs/product/<id>`）**中的确定性生产器从原始源码、文档或命令目录离线生成（`seedling`）。
   - `observation`（观察层）：运行期或扫描器采集到的观察与条目关联证据。
   - `contribution`（回注层）：经过验证且带有逐字引文的团队回注（如新沉淀的 `pitfall`、`procedure`）。
2. **「公共空间」与个人空间（`KnowledgeSpaces`）**：
   - **公共空间**（底层内部标识为 `team`，面向所有用户展示为「公共空间」）：团队共享的已核验知识条目集合，团队本身当前用于工作流与系统资源分配。
   - **个人空间**（`PersonalKnowledgeSync`）：成员私有的草稿、笔记与记忆同步存储；若要把个人空间内容提交共享给公共空间，必须通过 `SHARE_*` 边界检查（验证依据 `quote` 一致、不含个人凭据或未审查二进制、`SPACE_RESULT_GROUNDS_PRIVATE` 防个人私有依据污染团队产出）。

---

## 二、用代码生产知识树：以 Demo `edge-gateway` 产品包为例

产品包里的每个**生产器（Producer）**同样是一个无副作用函数。在 `packs/product/edge-gateway/` 中，我们为每个版本 `build` 声明命令行树生产器与运维手册生产器：

```ts
// Example product producer emitting version-locked command & manual nodes.
export interface ProducerInput {
  build: string;
  catalog_doc: { commands: Array<{ path: string; syntax: string; summary: string }> };
  manual_doc: { sections: Array<{ topic: string; body: string }> };
  source_refs: { catalog: string; manual: string };
}

export default function produceKnowledge(input: ProducerInput) {
  const entries = [
    ...input.catalog_doc.commands.map((cmd) => ({
      path: `/commands/${cmd.path}`, // e.g. /commands/gateway/listener/https
      kind: 'definition',
      statement: `${cmd.syntax}\n${cmd.summary}`,
      fragments: [{ reference: `${input.source_refs.catalog}` }],
    })),
    ...input.manual_doc.sections.map((sec) => ({
      path: `/manual/edge-gateway/${sec.topic}`, // e.g. /manual/edge-gateway/tls-setup
      kind: 'procedure',
      statement: sec.body,
      fragments: [{ reference: `${input.source_refs.manual}` }],
    })),
  ];
  return { entries, warnings: [] };
}
```

### 同步、育苗与树根锁定 CLI

```bash
# 启用产品包并从配置好的只读来源同步知识树（为每个构建生成内容寻址 root）
export CIRCLE_HUB_DATA_DIR=/tmp/ch-demo/d
./bin/circle-hub pack activate edge-gateway
./bin/circle-hub knowledge sync --product edge-gateway
```

---

## 三、运行期喂入（`feeding`）、外部归位校验与同步协议

1. **受控喂入与游标（`feeding_offset`）**：在某次运行启动时（`start_run`），引擎为本运行绑定唯一树根 `root`；模型调用 `get_nodes` 或 `resolve_reference` 读取节点时，Hub 在返回结果尾部附带已喂入摘要清单（`feeding_objects`）与大小上限控制（`MAX ProduktIndexBytes` 等限制见 `hub/config`），并在提交验证时确认没有引用未在运行内绑定的私有节点（`SPACE_SEARCH_IN_RUN` 禁止在运行中越权全文检索）。
2. **`hub/jev` 的 K04 边界**：Hub 永远不调用任何外部模型或分类服务；[`hub/jev/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/jev/api.ts) 中保存的仅是对外置结构化判断（`noul` / `choice` / `score` 题面）与归位提议（`placement_proposal`）的纯确定性格式校验器——**如果未来启用模型辅助归位，也是外部 bot 提出提议、Hub 只用代码验证格式与引文**。
3. **跨端个人同步协议**：要在桌面端或第三方工具中实现增量知识与记忆拉推，遵循规范页 [同步协议 v1（英文规范）](../protocols/knowledge-sync-v1.md)（[中文概述](../protocols/knowledge-sync-v1.zh-CN.md)），错误码表与注册码保持自动生成对齐。

---

**下一章**：[7. 只读连接器与凭据保险箱](07-connectors-and-vault.md) —— 安全读取外部工单、配置库与文档系统而不泄露一行密钥。
