---
name: case-location
description: Locate each test mindmap or test case's product line, version, version line, release train, module, declared build names, and explicit story or defect ID fields from the agile testing platform directory tree. Triggers on Chinese phrases like “定位测试脑图”, “查测试用例属于哪个版本和模块”, “定位用例所属产品线和构建”, or “查脑图关联的需求和缺陷号”.
---

Place each mind map or case: product line, version, version line, release train, module, the build name in the directory and title, and linked requirements and defects. Do not submit a result.

`knowledge:<view>:<product>:<build>[?parameters]`. Copy the registered case. Examples: ORBIT, Rel_ORBIT_7_1_0_30. Do not write orbit, and do not change the delimiter. This start binds an agile mind map. Use a knowledge view only when one is written.

(1) `@` used as the delimiter. Wrong: `knowledge:facets@ORBIT@Rel_ORBIT_7_1_0_30?kind=case&by=commands`. Right: `knowledge:facets:ORBIT:Rel_ORBIT_7_1_0_30?kind=case&by=commands`.
(2) The build is missing. Wrong: `knowledge:facets:ORBIT?kind=case&by=commands`. Right: `knowledge:facets:ORBIT:Rel_ORBIT_7_1_0_30?kind=case&by=commands`.
(3) A required parameter is missing. Wrong: `knowledge:index:ORBIT:Rel_ORBIT_7_1_0_30?key=commands`. Right: `knowledge:index:ORBIT:Rel_ORBIT_7_1_0_30?kind=case&key=commands`.

1. `pack`=`case-location`. `inputs.documents` e.g. `[{"external":"agile:mindmap:<document id>"}]`. Do not write `product`. To compare a build, `build` and `version` are top-level, not in `parameters`. About 40 documents (one, if by case). The end note says the omitted items and the `get_nodes` page.
2. The summary is the location. Read `result.reference`. The version basis is the locked root, not the document's version.
3. Relay conclusion and confidence. A version layer uses the declared hierarchy. A title counts only if the whole span matches. No prose, date, or patch. “目录版本层自相矛盾”: keep each version and the directory text; report it first. “不确定”: missing fact and next step. “与声明矛盾”: the tree wins. The directory is the platform list, not a quotation.
4. `build_candidates`: both families, newest first (no time last: “制作时间未知”). Text: name (family), made date, “基于 <基础构建>”, “已发布 <日期>” or “未发布”, 12 then “另有 N 个”. A written name is the label start only. Candidate or alias base: support. Another line: advisory fail. Unlisted: `build_not_listed` and “不认识不等于写错”. No line or no build: unknown, not "no build". Conflict: say it, then each line. Candidates are the base at start.
5. Whole field only: `bug:33001` defect, `story:33001` requirement, comma-separated non-zero decimals, ≤12 digits, no leading zero, space, or full-width form. Not from prose. A pure-digit span is still an undeclared type. `id_ranges` uses only the caller's range and marks “声明的范围”. If it cannot separate types, both sources are candidates; existence does not decide the type. Past 20: “另有 N 个”.
6. `line` and `product` fill only what the tree omitted, marked declared. `granularity`=`case`: one item per case (tag, or priority 2; decision 18).
7. `submit_result` does not change the conclusion.

Step 1 binds the PLM source only. It does not claim the id is in PLM. The check waits on hub-read-absence.

Feed: locked sprout and frozen sequence. See `tables/knowledge-structure.json`.
