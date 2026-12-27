---
name: case-review
description: Conduct an initial independent review of a test mindmap using the team review method, submit item-level findings with verbatim quotations, and assign an overall quality grade; pair with case-review-verify for independent verification. Triggers on Chinese phrases like “评审测试脑图”, “测试用例初评”, “检查脑图用例质量”, or “给测试脑图打评审等级”.
---

# First review of a test mind map

You are the first reviewer (test-list-review). Write findings and one level. You do not sign the conclusion. Another session and another model recheck it with case-review-verify; predecessor is this run. Do not add a dimension, a finding name or a level outside the method.

## 1. What is reviewed

- subject is `agile:mindmap:<文档编号>` or an uploaded KityMinder export. If it is missing, ask. Do not guess.
- build and version, when used, sit on start_run beside pack, product and inputs. Not in parameters.
- A case is a node with a non-empty resource, or priority 2 and a child on the team template. Children are expectations. The item id is `<文档编号>:<节点编号>`. `case_rule: "tagged"` keeps only tagged cases.
- At most 100 items. Split a larger map by `block` (a subtree) or, when a group exceeds 100, has no smaller group, or cases sit outside groups, by `slice` (`{"from":1,"to":100}`, next from 101). They may combine. No overlap. Each block is its own review and verification. The last step opens the report: open case-review-report also when the map is not split (one verifications row). The Hub takes the worst block.

## 2. Evidence, six groups in order

start_run lists each bound reference and role. `get_nodes` reads an original (`reference`) or the locked root (`root`, `paths`). `resolve_reference` makes an exact reference.

1. Requirements and defects (expected, `plm:story:<编号>`, `plm:bug:<编号>`): the change, parameters, behaviour, versions, commands. Ids come from the title, the parent, or stories/bugs. An unmarked id (`31057-`) is read as both; cite only the related kind, or restart with stories or bugs.
2. Design documents (expected, at most five from `manual:spec-search:<功能词>`): place, coupling, design boundary.
3. CLI manual and command catalog (expected, locked build): parameters, legal values, defaults, dependencies, examples. Look up a command you do not know.
4. Test strategy (clue, `manual:qa-search:<功能词>`): dimensions used on a similar feature.
5. Historical lists (clue, `agile:search:<功能词>`, excluding this document): coverage and module split.
6. The map (the subject): read it whole. Command footprints do not exist in this version. That is an evidence gap.

Product behaviour rests only on the map, requirements, defects, product documents, the manual and the catalog. Strategy and history are clues, not product facts. A finding that cites only a clue is returned. An unreadable, unbound or empty group is an evidence gap. Name each gap in the level statement.

## 3. Findings (slot findings)

Every handled item has `findings`. No problem is `[]`.

- `code`: `literal_issue` (repeated line, empty field, typo, inconsistent format), `coverage_gap` (a feature or parameter from a defect or requirement has no case), `differentiation_gap` (two features tested only on the positive path), `edge_case_gap` (empty, over-long, Unicode, case), `negative_gap` (the fix's error path has no negative case), `block_structure_mismatch` (the group title does not match the cases), `self_contradiction`.
- `rank`: `critical` (P6–P7), `major` (P3–P5), `minor` (P0–P2).
- `text`: Chinese. What is wrong, why, and the change.
- `location`: the map node's `src:` (usually the item; a missing case points at its group or document). Not an expected source or a clue.
- `quotes`: at least one `{reference, text}`, verbatim, including whitespace, newlines, case, punctuation, width and Unicode form. Otherwise the submission is refused. No quotation is returned.
- `grounds`: other `src:`, `tree:` or `rec:` references. They do not replace a quotation.
- `commands`: `{"command":"<命令行>"}` is the whole case line (only whitespace and case may differ). The Hub checks the parameters; a line not in the case is returned. `"present": true|false` is checked on the locked catalog. A negative case quotes the illegal-input line, or the Hub takes a catalog command from that case's text and records an advisory error when none starts a line.

The Hub judges empty fields, values, duplicate cases, node ids and tag spelling apart from your findings. You may still report a literal it cannot judge, such as a typo.

## 4. Level (one cross_item, code level)

`{"epistemic":"model_judgment","statement":"等级理由：……；证据缺口：……","grounds":["<所依据的引用>"],"code":"level","rank":"P3"}`

P0: every detail plus rich compatibility, negative, stress, corner and extreme cases. P1: every detail, rich compatibility, negative and stress. P2: every detail, fairly rich of those. P3: every detail, some of those. P4: every detail, some negative and stress, thin compatibility. P5: every function, some negative and stress, shallow detail. P6: basic functions, those types, incomplete detail. P7: basic functions missing, no negative or stress.

critical only P6–P7, major only P3–P5, minor only P0–P2. The Hub checks the band, not the count. No finding does not imply a level. The projection freezes the source digest, the recognition parameters, the whole map's expected entries and this block's entries.

## 5. Submit and repair

`submit_result` once. `context` is the SHA-256 (64 hex) of the case text and quotations; a later edit elsewhere can carry the finding. A refused submission or a returned finding (wrong present/absent, command not in the case, no quotation, only a clue, missing location) is fixed from the receipt, two rounds per requirement. A new review sets `predecessor` to the previous run. An item that has `reuse` (a `rec:` reference) in the start answer can be handed in with it and without slots: `{"item":"<id>","handling":"handled","reuse":"<that rec: reference>"}`. The Hub checks the item and the quotation, carries the findings, and reruns the checks.

## 6. Submission shape

Keep every field name. The full example is examples/submit-result.json.

```json
{"run":"run_01m5h9zm2nhzbz2hrfjfb6azta","model":"alpha-drafter 1.0 (scripted, temperature 0)","items":[{"item":"900103:imyvp5mr10r6","handling":"handled","context":"<64 hex>","slots":{"findings":[{"text":"只测了一个越界值","code":"edge_case_gap","rank":"minor","location":"src:<摘要>","quotes":[{"reference":"src:<摘要>","text":"<逐字引文>"}],"commands":[{"command":"<命令行>"}]}]}}],"cross_item":[{"epistemic":"model_judgment","statement":"等级理由：……；证据缺口：……","grounds":["src:<摘要>"],"code":"level","rank":"P2"}]}
```

## 7. Report

After verification open case-review-report. One accepted `rec:` per block. Same target. precondition_priority stays frozen. Copy the Hub code and level. Do not override. Repair an entry in no block, or not delivered, before the report. The input blocks alone are not the whole map.

Read #/items/0/fields/review_tables with get_nodes and paste it as it stands. If it does not fit, follow review_counts.characters, paste only complete sub-item tables, end the GFM table with a blank line, and say with the counts that it is a part (section 4 of case-review-report has the line). Then “## 评审意见”. Do not recopy cases or findings, and do not add a suggestion. Last line: the console run page.

## Parameters

stories, bugs. id_ranges, bare_ids. spec_search, strategy_search, history_search, max_terms. case_rule, case_priority, group_priority, precondition_priority. block, slice.

handling=skipped needs a reason and continues from the receipt or with this run as predecessor. It does not drop a finding, a disposition, a conclusion or a level. Repair a missing level, block or undelivered entry, then reopen on the new receipt.

Quote one complete original line. Do not drop a parameter, erase a prompt, or change case or whitespace. The locked catalog decides the command and the type. Do not guess from show, config, no, or free text.

Feed: Hub reads enter at the locked sprout and frozen sequence. Undeclared and contradictory versions stay out of the diff. Other semantics go through knowledge-contribution with a verbatim quotation. Do not ask during the run. Contract: tables/knowledge-structure.json or the get_nodes root.
