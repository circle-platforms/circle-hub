---
name: knowledge-flow
description: 成员自建、挂载与按需使用个人或公共知识库，以及在无官方版本手册时挂载研发 Spec 或 SVN 补充来源时使用。
---

# 自建与按需知识流（knowledge-flow）

用于统一配置与读取自建或按需知识库，无需管理员提前在控制台跑整库同步；支持五类来源，并区分**维护者个人可用**与**公共空间共享**：

1. **五类来源**：
   - `mcp_platform`：按需直读已接入业务平台与构建/文档原件（通过标准 MCP `resources/*` 与三层缓存）。
   - `rag`：客户端（Circle / 个人 Bot 宿主）完成文本切块与向量化（Embedding），只向 Hub 提交 `rag-ingest-batch@1`（源摘要、UTF-8 字节起止、原文摘要、预计算向量）；Hub 绝对不调用任何向量模型或生成模型，仅按余弦相似度与原文摘要校验检索。
   - `plain_text`：直接挂载上传的纯文本 / Markdown / ADoc 原件。
   - `circle_memory`：将日常会话记忆导出为受控快照原件后挂载，保留个人声明出处标注。
   - `external_kb`：连接只读外部知识库资源与集合。
2. **维护权与两级可见性**：
   - 谁创建/配置谁维护（`maintainer` 等于提交者账户）；`personal` 仅维护者本人可见可用，其它成员与管理员均无权读取；`public` 对已获产品/公共空间授权的成员开放只读使用。
3. **答复呈现与事实审计边界（08-7）**：
   - 面向成员的回答正文不直接打印底层 `[src:...]`、`[tree:...]`、`[rec:...]` 引用编号，保持回答简洁自然；
   - Hub 侧在审计账本（`rag-retrieve-result@1.hits[].provenance_ref` 与 `audit_provenance_ref`）完整保留逐字切片与原件摘要，供 `resolve_reference` 与回溯核验；
   - 当检索返回 `evidence_status = not_in_manual` 时，直接说明「手册里没有写」及查过的来源，禁止模型补充猜测或编造命令。
4. **无官方手册时的显式选择（15-2）**：
   - 文档服务器和构建站均未收录目标版本手册时，如实披露所有已查来源（`checked_platforms`），通过 `manual-fallback-decision@1` 由用户选择 `wait_for_docs`（等待发布后重试）或 `force_continue_with_declared_sources`（挂载 `rd_spec`、`version_control` 或 `local_upload` 并在产出的构建与交付记录中明确标注 `provenance_grade = declared_supplement`）。
