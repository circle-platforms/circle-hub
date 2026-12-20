# DOCX 文档格式通用 skill 包

本包按决定 72 独立发布，不随 Hub 发布；团队版本由管理员显式安装。它解释 DOCX（WordprocessingML）文件结构，不识别产品、不判断哪些段落属于何种业务角色。

## 发布、安装与依赖

用 `node packs/skill/docx-format/api.ts sign` 重签，`check` 检查；`stage <目录>` 导出仅含清单文件的发布目录。管理员以 `circle-hub pack publish <目录>` 发布，再 `circle-hub pack install docx-format@<版本>` 安装。安装后，媒体类型为 DOCX 的原件（例如文档库按字节读到的文件）由 `docx@1` 解析，引用写 `src:<摘要>/docx@1/p/<序号>`，全文写 `src:<摘要>/docx@1/doc`。

## 读什么

- 容器：只解压 `_rels/.rels`、它指向的主文档部件、主文档关系和样式部件；图片等其余成员不解压。拒绝加密、分卷与 ZIP64 容器；每个部件的解压量不超过 32 MiB、解压比不超过 200，大小与 CRC 按中央目录检查。
- 正文：主文档 `body` 按文档顺序读段落，表格单元格里的段落、内容控件（`sdt`）和修订插入（`ins`、`moveTo`）照读；修订删除（`del`、`moveFrom`）、域代码（`instrText`）、图形与文本框不是正文。制表符写作 `\t`，换行写作 `\n`，不间断连字符写作 U+2011。
- 片段：只列非空段落，选择器 `p/<序号>`（从 1 起）；片段数据给样式 id、标题级别（段落或其样式链的 `outlineLvl`，或样式名 `heading N`）和表格位置（表格、行、单元格序号，均从 1 起）。`doc` 是全文：全部非空段落按顺序以换行连接，只在按需定位时给出，不进选择器清单，所以每段原文在片段和引文单元里只出现一次。
- 没有读的：页眉页脚、脚注尾注、批注、编号列表的自动编号文字。

## 限制

声明的原件上限是 64 MiB，这是契约允许一个 skill 声明的最大值；更大的原件，`start_run` 返回 `maxBytes` 解析失败。

原件超过约 48 MiB 时，`start_run` 能绑定它，`get_nodes` 引用段落却被拒绝（`SANDBOX_OUTPUT_TOO_LARGE`，限额 `document_cache_bytes`）：Hub 的文档缓存预算是 192 MiB（`hub/refs/resolve.ts`），一个解析过的 DOCX 按原件大小的约 4 倍计入（`hub/refs/README.md`，Skill parser limits）。2026-12-20 在开发机上用只含一个媒体成员的 DOCX 实测：47 MiB 可以引用；48 MiB 和 63 MiB 能绑定，引用被拒绝；66 MiB 在 `start_run` 被 `maxBytes` 拒绝。

两种情况下原件都已按字节保存，只是不能按段落引用。旧版二进制 `.doc` 不是 ZIP 容器，不由本包解析。
