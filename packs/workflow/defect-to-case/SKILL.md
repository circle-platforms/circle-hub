---
name: defect-to-case
description: Draft regression test cases from one or more PLM defect records (symptoms and fix notes) while Hub verifies case structure, CLI command syntax and parameters, verbatim expected-result quotations, and structural deduplication against indexed cases on the locked build. Triggers on Chinese phrases like “缺陷转用例”, “根据缺陷起草回归测试用例”, “把缺陷补成测试用例”, or “从缺陷修复说明生成用例”.
---

# Draft regression cases from defects

Draft regression cases from a defect's symptom and fix. The Hub checks structure, the command and its parameters, the quotation behind each expectation, and whether an indexed case already says it.

## 1. Inputs

- build and version, when used, sit on start_run beside pack, product and inputs. Not in parameters.
- defects: one or more external ids (`plm:bug:<编号>`). Draft a regression case for each. When a defect cannot be drafted (an internal refactor, no external command or behaviour), skip the item (`handling: "skipped"`) and state the reason.
- indexed_cases: the locked build's case index. Bind `knowledge:index:<product>:<build>?kind=case&key=commands&fields=commands,document,node,title,negative,case_structure`. Do not write `only`, and do not put `read_keys` in the slot. The Hub computes the read key from the command's CommandIdentity path and rebinds the index, on that same revision, to `only=<命令路径>&fields=commands,document,node,title,negative,case_structure`. No case for that command means no duplicate in range.
- `max_cases`: 1 to 20, default 6. `priority`: 1 to 3, default 2.

## 2. Evidence

After start_run the Hub binds the defect and the related sources.
0. Optional manual, before the run: from the locked build, confirm the line and that the manual can be read, then bind inputs.manual to `{"external":"manual:cli:<运行版本线>"}` on that same line. If no manual can be read, do not bind one. Cite the fix field or a fix_notes comment. Do not bind an unreadable object. On manual_missing, check again and rebind when it can be read. The Hub does not bind the manual.
1. The defect (subject and expected source): the symptom and the fix. Both come from content. Do not ask for the text, and do not guess the field or the action code. When content.fix_field is non-empty, quote `json@1/p/fields/<fix_field>` (the name is settings.bug_fix_field). Or quote one comment at `json@1/p/fix_notes/<序号>/comment` (actions are settings.bug_fix_actions). If neither exists, the run refuses and names the missing setting. Hand that to the integrator. Do not ask the user for the fix text.
2. Manual and command catalog (expected): signatures, parameter types and ranges on the locked root. Look up a command you do not know.
3. Indexed cases: what the locked build already covers.

## Knowledge view ids

`knowledge:<视图>:<产品>:<构建>[?参数]`. Four colon-separated segments. Parameters follow `?`. Do not use `@`. Do not omit a required build or view parameter. Copy the product's registered case. This pack's index (synthetic product ORBIT, build Rel_ORBIT_7_1_0_30): `knowledge:index:ORBIT:Rel_ORBIT_7_1_0_30?kind=case&key=commands&fields=commands,document,node,title,negative,case_structure`.

## 3. Cases (slot cases)

Each handled defect drafts 1 to `max_cases` cases in `slots.cases`.

- `title`: non-empty, at most 200 characters.
- `priority`: integer 1 to 3. 1 is highest. Default 2.
- `negative`: a negative case is `true`.
- `expects_refutation`: a positive case is `negative: false` and `expects_refutation: false`, and the command parses on the locked catalog. A negative case (a parameter out of range) is `negative: true` and `expects_refutation: true`. If the catalog accepts that line, the Hub returns it for repair.
- `preconditions`: strings.
- `steps`: `{text, command}`. At least one step has a command.
- `expected`: each row has its own `quote` at `/cases/<序号>/expected/<序号>/quote`. Do not put the quotation on the case. Do not write `identity`, `after`, `digest`, `sha256`, `original`, `span` or `byte_span`. The Hub resolves `reference` to the source digest, parser and fragment, then locates the quotation's offset and length. `text` is a non-empty verbatim piece of that quotation. `quote` is `{text, reference}`. reference is one `resolve_reference` accepts. The fix is `src:<缺陷摘要>/json@1/p/fields/<fix_field>` or `src:<缺陷摘要>/json@1/p/fix_notes/<序号>/comment`. A manual quotation is `src:<手册摘要>/<解析器@主版本>/<片段路径>`.
- `id`: a stable id for this draft.
- `resource`: tags whose text equals `text` in `tables/resource-tags.json`, at least one test type. A functional case may be `["functional"]`, a negative case `["negative"]`. Case, width and synonyms are not rewritten. `negative` must match the tag's negative property. `tags` keeps the original and is not the test-type declaration.

## 4. Checks and repair

1. Boundary: the quotation is verbatim in the fragment (`QUOTE_MISMATCH`). The reference resolves in a bound source (`REFERENCE_UNRESOLVED`).
2. Facts: `shape` (empty title, missing step or expectation, priority out of range, an undeclared resource tag, a duplicate in this submission; tag shape is advisory). `commands` (type, range, or a missing command; a negative case whose refutation does not match; up to 2 rounds). `grounded` (only this defect's `json@1/p/fields/<fix_field>` or `json@1/p/fix_notes/<序号>/comment`, or a fragment of the manual slot). quote is only text and reference. A quotation that is not unique, or an original that cannot be read, stays unknown. Expectation text that is not a verbatim piece is returned, up to 2 rounds. `not_duplicate`: the Hub computes the read key and rebinds the index. Do not write read_keys. No case on those commands means no duplicate in range. A same-command case is compared as case-structure@2. Missing author structure is unknown, not “no duplicate”.

## 5. Submission

`submit_result` once. Keep every field name. The full example is examples/submit-result.json.

```json
{"run":"run_01m5h9zm2nhzbz2hrfjfb6azta","model":"synthetic-model","items":[{"item":"74001","handling":"handled","slots":{"cases":[{"text":"widget 健康检查间隔配置测试","quotes":[{"reference":"src:345222e457e0a9333587bf2613c8aa690b0d508cab1ae4eb7e3f14ef30e26982/json@1/p/fields/fix","text":"健康检查间隔设置成功"}],"data":{"title":"widget 健康检查间隔配置测试","priority":2,"negative":false,"expects_refutation":false,"preconditions":["widget 服务正常运行"],"steps":[{"text":"执行配置健康检查间隔命令","command":"widget health interval 60"}],"expected":[{"text":"健康检查间隔设置成功","quote":{"reference":"src:345222e457e0a9333587bf2613c8aa690b0d508cab1ae4eb7e3f14ef30e26982/json@1/p/fields/fix","text":"健康检查间隔设置成功"}}],"id":"draft-1","resource":["functional"]}}]}}]}
```

The Hub computes the duplicate key and the expectation identity. Do not add them on a repair round. Truncation, a skip, or a per-key cap stays unknown: reread on the same revision from missing_fact and next_action. A visible duplicate is still refused. Do not deduplicate by title or a text prefix. When a same-command case lacks case_structure, the author fills the structure and a new root is produced. status is the original JSON status only.

When the index is truncated only because some cases lack a fact the query needs (`unknown_only` and `unknown_entries`), the Hub still binds it and the receipt carries defect-to-case.index_unknown_entries. A visible duplicate is still refused. A draft with no duplicate found is unknown. Tell the user the unknown count and the view's next step. Do not call it no duplicate, and do not call it a duplicate. The same revision cannot fill those facts. Reopen on a new input after they are filled. Any other truncation still refuses the bind.

Feed: Hub reads enter the feed at the locked sprout and frozen sequence. Undeclared and contradictory versions stay out of the diff. Other semantics go through knowledge-contribution with a verbatim quotation. Do not ask during the run. Contract: tables/knowledge-structure.json or the get_nodes root.
