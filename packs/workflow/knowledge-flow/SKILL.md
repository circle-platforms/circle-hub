---
name: knowledge-flow
description: Create a personal knowledge base, register an R&D spec or SVN path as a declared version supplement, ingest client-side RAG chunks and embeddings, or record a manual-fallback decision when official docs are absent. Triggers on Chinese phrases like “自建知识库”, “把 spec 或 SVN 设为补充来源”, “写入 RAG 切片和向量”, or “记下等文档发布还是强行继续的选择”.
---

# 自建知识库（knowledge-flow）

这个工作流只有一个输入：`subject`，一份 JSON 文档。Hub 在开始运行（start_run）时登记它，登记的是**开运行的这个账户自己的**知识库：不用管理员先同步，也不用再提交结果；运行照常用 submit_result 收尾。Hub 不调用任何模型，只检查和保存。

## 建一个知识库

1. 把定义（`knowledge-flow@1`）用 upload_file 上传，引用写进 `subject`；定义里用到的文档先上传，引用写进定义的来源；同样的引用也可以绑在 `originals`，运行里引用原话时用得到。
2. **谁开运行谁维护**：定义里的 `maintainer` 必须是开运行的账户自己；写了别人，整次运行被拒绝，什么也不建。已有的知识库标识被别人用着，也不能占用或改它。
3. 五种来源（`source.kind`），由用户决定：
   - `mcp_platform`：直接用已连接的系统里现有的内容和结构，只写位置（`locators`），内容不存进 Hub，每次用到时按读的人自己的权限去读。
   - `rag`：切块和向量化由您这一边（Circle 或机器人）做，Hub 不调用模型；先建库，再用这个工作流写入 `rag-ingest-batch@1`（切片的原件、字节范围、原文摘要、向量），Hub 验证每一段在原件里的位置和摘要后保存。
   - `plain_text`：上传的纯文本、Markdown 或 ADoc 原件。
   - `circle_memory`：用户明确选定的 Circle 记忆，导出成一份原件后上传，再挂上。
   - `external_kb`：外部知识库的资源和集合，只读。
4. 回答会写明：知识库的标识和标题、来源、谁维护、现在谁能用。

## 谁能用

- 建好的知识库**只有维护人自己**读得到、列得出、问得到，管理员也不例外；管理员只看得到它存在、谁维护。
- 定义里的 `visibility: public` 只是申请。设成**通用**要管理员决定（`circle-hub knowledge flow-set <标识> public`，或控制台）；通用以后，大家按各自读产品的权限用它。
- 维护人的账户停用后，他的通用知识库暂停给别人用。

## 怎么问

- 在 Circle 里和别的知识一样问：get_nodes 带 `search`（按词）和 `scope`，找得到自己的和通用的知识库里含这些词的段落；`mcp_platform` 和 `external_kb` 的知识库内容在系统里，按词检索不读它，回答里会写明没有检索。
- `resources/list` 列出能读的知识库（`circle-flow://<标识>`），`resources/read` 读它的定义。
- 回答里不带出处编码；段落的引用在“供模型引用”里。引用原话要逐字，Hub 按原件验证；手册里没有写的就说没有写，不编。

## 新版本没有手册时

start_run 锁定的版本在文档服务器上没有手册时，Hub 的回答会说明是哪个版本、查过哪里，让用户选择：

1. **等文档发布**：先不用这个版本。
2. **强行继续**：把研发的 spec 文档、SVN 等设成知识库的来源，定义里写上 `product_scope`（产品）和 `version_line`（版本线），`provenance_grade` 写 `declared_supplement`；这个知识库挂到那个版本的知识上，只有设它的用户读那个版本时带着它，标明是自己设的补充来源，不是正式发布的手册。

用户的选择可以用 `manual-fallback-decision@1` 记下（`wait_for_docs` 或 `force_continue_with_declared_sources`，强行继续要挂上至少一份来源）。
