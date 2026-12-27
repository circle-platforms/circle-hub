---
name: quality-board
description: Compute a build-level test case quality board grouped by version line and module, reporting case counts, missing and vague expected-result ratios, negative-case ratios, and test-type coverage without binding a product line. Triggers on Chinese phrases like “用例质量看板”, “统计各模块无预期结果和含糊预期结果占比”, “查看版本测试用例质量指标”, or “统计负面用例和测试类型覆盖”.
---

Per (version line, module): case count, no-expectation share, vague-expectation share, negative share, and the total. Do not submit a result.

`knowledge:<view>:<product>:<build>[?parameters]`, parameters after `?`. Copy the registered case. Examples: ORBIT, Rel_ORBIT_7_1_0_30. Do not write orbit, and do not change the delimiter.

(1) `@` used as the delimiter. Wrong: `knowledge:facets@ORBIT@Rel_ORBIT_7_1_0_30?kind=case&by=commands`. Right: `knowledge:facets:ORBIT:Rel_ORBIT_7_1_0_30?kind=case&by=commands`.
(2) The build is missing. Wrong: `knowledge:facets:ORBIT?kind=case&by=commands`. Right: `knowledge:facets:ORBIT:Rel_ORBIT_7_1_0_30?kind=case&by=commands`.
(3) A required parameter is missing. Wrong: `knowledge:index:ORBIT:Rel_ORBIT_7_1_0_30?key=commands`. Right: `knowledge:index:ORBIT:Rel_ORBIT_7_1_0_30?kind=case&key=commands`.

Copy, same product and build:
`knowledge:facets:ORBIT:Rel_ORBIT_7_1_0_30?kind=case&by=line,module,has_expected,negative,test_type_status`
`knowledge:facets:ORBIT:Rel_ORBIT_7_1_0_30?kind=case&by=commands`
`knowledge:facets:ORBIT:Rel_ORBIT_7_1_0_30?kind=case&by=line,module,tags,resource_empty,tag_valid`

1. `pack`=`quality-board`. `inputs.facets`=`{"external":"<count id>"}` (`by` may add `priority`; grouping unchanged). Also `inputs.placement`=`{"external":"<commands id>"}`, advisory: unplaced count only, not a threshold. For test-type coverage, `inputs.facets` is two objects plus the tags id. Do not merge count and tags. All three: same product, same root. No `product`, `version` or `build` — the ids name them, so the run does not lock another build.
2. Already computed. Item id is `<version line>/<module>` (`unplaced` if none). Summary: case count and the three counts and shares. Read `result.reference` with `get_nodes`. Follow the end note.
3. Relay measures and the threshold as they stand. A share is `num/den`; relay the display value. A share beyond its limit is an advisory fail. Equal to the threshold is not over. Parameters: `max_missing_ratio`, `max_vague_ratio` (default 0.05), `min_negative_ratio` (default 0.02).
4. `totals` in `cross_item`: case count and the three totals. Unplaced (no command placement, not "no tree place") is included. Unread sources are not: indexed cases only. Relay truncation.
5. A threshold is a management signal, not a defect. To the user do not write “未通过的测试” or “质量不合格”, but “超过阈值” or “低于阈值”.
6. `submit_result` is optional and does not change the board.
7. Tags: six types seen or not, and untagged cases. Not a count per type. Other 18 need steps: open template-gap. Unseen is not "no such test".
8. Truncated or unread: tell the user “部分” and “在已读的来源里没看到”. Pages continue on bind; if still short, fill the source or ask the maintainer.
9. Relay the unplaced total. Truncated `placement` with no empty group is not zero: rebind a complete `by=commands` of the same root.

Vague share: an accepted case-review judgment, same root and original. `inputs.cases`=`knowledge:index:<product>:<build>?kind=case&key=case_location`; `inputs.reviews`=its `rec:`. State judged denominator, unjudged, conflicts. Zero denominator is unjudged. Do not relay old `vague_expected`. Negative denominator: declared test type only. A quotation is not the judgment.

Feed: locked sprout and frozen sequence. See `tables/knowledge-structure.json`.
