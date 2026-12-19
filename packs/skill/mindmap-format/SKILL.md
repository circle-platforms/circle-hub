---
name: mindmap-format
description: Read and normalize KityMinder, XMind, and Markdown test mindmaps from local files, relative workspace paths, or the Hub, returning original structure, module counts, cases with steps/expected results/autoid, structural problems, enrichment clues, search reports, and quote byte spans. Triggers on Chinese phrases like “读取测试脑图”, “规整脑图”, “扫描工作区脑图”, or “定位脑图引文跨度”.
---

# Mindmap format reader (`mindmap-format`)

## Terms
- **Structured mindmap report (`mindmap-read@1`)**: unified output for KityMinder, XMind (`.xmind` Zen/2020+ `content.json` and older `content.xml`), and Markdown mindmaps, containing test cases, module counts, node-level structural problems, and enrichment clues (defects, stories, products, commands) for Hub lookup.
- **Search disclosure report (`mindmap-search-report@1`)**: workspace search result that lists every candidate on multiple matches so the user can choose, and discloses `searched_locations` and `query_terms` on zero matches without ranking or pruning by keyword score.

## Operating rules
- Read structure from node positions and declared fields; don't infer categories from prose wording or rank multiple search candidates by keyword score, because guessing silently drops or misclassifies authored cases.
- Report format or permission failures using the five call-error categories with concrete facts and next steps.
- Write tool outputs only to new files (`0600`, no overwrite) using relative paths inside the working directory, and wrap argument values in single quotes.

## Local CLI tools

### Read from a local file, workspace, or the Hub
`read-mindmap.ts` supports `file` (with optional `--normalize-out` and `--format auto|kityminder|xmind|markdown`), `workspace` (bounded scan under a relative `workspace/` path), and `hub` (reads an agile-platform mindmap via `source-read` by document ID or `src:` reference):

```sh
node '<skill_dir>/tools/read-mindmap.ts' file --source '<export_file>' --normalize-out '<normalized_file>' --out '<result_json>'
```

```sh
node '<skill_dir>/tools/read-mindmap.ts' workspace --workspace-path '<relative_path>' --out '<result_json>'
```

```sh
node '<skill_dir>/tools/read-mindmap.ts' hub --hub %HUB_URL% --id '<doc_id>' --out '<result_json>' <<'EOF'
%HUB_TOKEN%
EOF
```

### Parse model and locate original quote byte spans
- `node '<skill_dir>/tools/parse-model.ts' --source '<source_file>' --out '<model_json>'`: parse the original file into a `kityminder@1` model with its source digest.
- `node '<skill_dir>/tools/locate-quotes.ts' --source '<source_file>' --model '<model_json>' --candidates '<candidates_json>' --out '<result_json>'`: pass candidates as `[{"item":"<case_id>","selector":"<node_selector>","text":"<display_text>"}]` to obtain exact original byte spans (`quotes`); rejects files that underwent character replacement.
