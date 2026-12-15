---
name: mindmap-format
description: Read and tidy a KityMinder, XMind or Markdown test mind map. Give the original structure, counts by module, cases with steps, expectations and autoid, structural problems at a node, clues the platform can fill, a workspace scan, what a search hit or missed, and the byte span of a quotation. Read by an agile-platform document number, a workspace path or a local file.
---

# Reading a mind-map format

One structured read (`mindmap-read@1`) of a KityMinder, an XMind (`.xmind` Zen/2020+ `content.json`, and the older `content.xml`) and a Markdown mind map. It extracts cases, counts by module, and clues for a linked defect, requirement, product or command (for the Hub's platform to fill in a second time), plus a bounded path scan of a workspace and a search-disclosure report (`mindmap-search-report@1`). It does not guess a class from the words of the body, and it does not score a candidate list by keywords (several hits are all listed for the user to choose; zero hits disclose the place that was searched and the words that were searched). A format or permission problem is one of the five call errors: the fact, then the next step.

## Local tools

A file that is written is created new (`0600`, not overwritten). A command writes only a relative path inside the work directory, and quotes each parameter value with single quotes. `read-mindmap.ts` supports `file` (including `--normalize-out` and `--format auto|kityminder|xmind|markdown`), `workspace` (scan a path relative to the local `workspace/`) and `hub` (read an agile-platform original through `source-read`, by document id or `src:`).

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

- `node '<技能目录>/tools/parse-model.ts' --source '<原件>' --out '<模型文件>'`: parse the whole original into a `kityminder@1` model, with the original's digest.
- `node '<技能目录>/tools/locate-quotes.ts' --source '<原件>' --model '<模型文件>' --candidates '<候选>' --out '<结果>'`: write candidates as `[{"item":"<用例编号>","selector":"<节点>","text":"<显示原文>"}]`. It gives the byte span in the original (`quotes`). It refuses when the original has had characters replaced.
