---
name: regression-scope
description: Find target-build regression test cases from two-build command changes without binding a product line. Triggers on Chinese phrases like “计算回归范围” or “查回归用例”.
---

# Regression scope

The Hub computes the scope from the two impact views: the cases in the later build that sit on an added or changed path. Do not submit a result. The scope is not a defect, and there is no fail.

## Knowledge view identifiers

`knowledge:<view>:<product>:<build>[?parameters]`: four colon segments; parameters after `?`. Copy the registered product case. Examples: ORBIT, Rel_ORBIT_7_1_0_30. Do not write orbit, and do not change the delimiter. Impact build is `<start>..<target>`. `prefix` defaults to `/`.

(1) `@` used as the delimiter. Wrong: `knowledge:facets@ORBIT@Rel_ORBIT_7_1_0_30?kind=case&by=commands`. Right: `knowledge:facets:ORBIT:Rel_ORBIT_7_1_0_30?kind=case&by=commands`.
(2) The build is missing. Wrong: `knowledge:facets:ORBIT?kind=case&by=commands`. Right: `knowledge:facets:ORBIT:Rel_ORBIT_7_1_0_30?kind=case&by=commands`.
(3) A required parameter is missing. Wrong: `knowledge:index:ORBIT:Rel_ORBIT_7_1_0_30?key=commands`. Right: `knowledge:index:ORBIT:Rel_ORBIT_7_1_0_30?kind=case&key=commands`.

Copy: `knowledge:impact:ORBIT:Rel_ORBIT_7_1_0_29..Rel_ORBIT_7_1_0_30?changed=definition&attached=case&attached_fields=document,node,title,priority,negative&catalog=commands@1`
`knowledge:impact:ORBIT:Rel_ORBIT_7_1_0_29..Rel_ORBIT_7_1_0_30?changed=behaviour`

1. Bind `inputs.facets` and `inputs.impact` as `{"external":"<copied id>"}`; facets uses the target root. (unknown_only=true) still starts (step 6). Any other truncation refuses the start: read notes and the root, report the budget or source exclusion, do not retry that root. `pack`=`regression-scope`. Impact must include `changed=definition` and `catalog=commands@1` (grammar of catalog members; manual text does not count; the five `attached_fields` only). `inputs.behaviour` `changed=behaviour` is a lead, not in the scope. No `product`, `version` or `build` at the top or in `parameters`.
2. Already computed. Summary: priority, document, changed-command count, first reason (added, removed, definition changed, or text only — a new command the manual already explains is not a modification). Read `result.reference` with `get_nodes`. Follow the end note.
3. Relay as it stands. Do not fill in or guess. In scope = support. No case on a changed path = unknown, not a failure. Relay the sentence count if a listed document is missing. An uncovered path may be unread.
4. `priorities` filters. `include_added` defaults true; false drops added paths (not recorded as uncovered). Cap 4,000; narrow with `priorities`. Empty is legal.
5. `submit_result` is optional and does not change the Hub's conclusion.
6. The client must `get_nodes` the facets `src:`. Check `kind=case`, `by=[commands]`, root, `truncated`, `unknown_only`, `unknown_entries`, `skipped`, `notes`. Only `truncated=false` and `skipped=0` is complete. `unknown_only=true`: N known; say “另有 M 个用例的命令归属未知（不是 0 个，也不算未归位），范围是否完整不知道”. M is `unknown_entries`. Other `truncated=true` is step 1. N = null-`commands` `count`, else 0 if `truncated=false` (read sources only). `skipped=0`: “有 N 个用例没有解析出命令（未归位），没算进回归范围”. `skipped>0`: “至少 N 个用例没有解析出命令（未归位），没算进回归范围；另有 K 份来源未读，其中的用例不知道” (K=`skipped`). N=0 still must not mean no unplaced case. Read `notes` now; the integrator must reproduce the root; it is reread automatically. Lead only: not a support, a refute, or a change to a placed case. `note.message` on both branches; the check has no count. N>0: at most one page from `build.root` (empty `commands`) with the next-page reference or cursor; not equal to N; not the whole root. Export a batch outside the repository. Ask the user. No generated placement and no model call. K2 is not connected.

Feed: locked sprout and frozen sequence. Undeclared or contradictory versions stay out of the diff. knowledge-contribution adds only a verbatim quotation. See `tables/knowledge-structure.json`.
