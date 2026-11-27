---
name: mindmap-format
description: 用于读取与规整 KityMinder、XMind 与 Markdown 测试脑图：给出原文结构、按模块计数、用例与步骤/期望/autoid、节点级结构问题、平台补全线索、工作区扫描、多候选/未命中检索披露及引用字节跨度；支持敏捷平台文档号、工作区路径或本地文件独立读取。
---

# 脑图格式读取

提供 KityMinder、XMind（`.xmind` Zen/2020+ `content.json` 与老版 `content.xml`）及 Markdown 脑图的统一结构化读取（`mindmap-read@1`），提取用例、模块统计、关联缺陷/需求/产品/命令线索（供 Hub 平台二次补全），以及工作区有限路径扫描与检索披露报告（`mindmap-search-report@1`）。不按正文词句猜测归类，不按关键词打分裁断候选清单（多份命中列出全部供用户自选，0 命中如实披露检索位置与检索词）；格式或权限问题按五类调用错误给出事实和下一步。

## 本地工具

写入文件均按只建新文件（`0600`、不覆盖）处理；命令只写工作目录内相对路径、用单引号包住参数值。`read-mindmap.ts` 支持 `file`（含 `--normalize-out` 与 `--format auto|kityminder|xmind|markdown`）、`workspace`（扫描本地相对 `workspace/` 路径）与 `hub`（经 `source-read` 按文档号或 `src:` 读取敏捷平台原件）。

```sh
node '<技能目录>/tools/read-mindmap.ts' file --source '<导出文件>' --normalize-out '<规整文件>' --out '<结果.json>'
```

```sh
node '<技能目录>/tools/read-mindmap.ts' workspace --workspace-path '<相对路径>' --out '<结果.json>'
```

```sh
node '<技能目录>/tools/read-mindmap.ts' hub --hub %HUB_URL% --id '<文档号>' --out '<结果.json>' <<'EOF'
%HUB_TOKEN%
EOF
```

- `node '<技能目录>/tools/parse-model.ts' --source '<原件>' --out '<模型文件>'`：把完整原件解析成 `kityminder@1` 模型，带原件摘要。
- `node '<技能目录>/tools/locate-quotes.ts' --source '<原件>' --model '<模型文件>' --candidates '<候选>' --out '<结果>'`：候选写成 `[{"item":"<用例编号>","selector":"<节点>","text":"<显示原文>"}]`；给出原件字节跨度（`quotes`），原件经过字符替换时拒绝。
