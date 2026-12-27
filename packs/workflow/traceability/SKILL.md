---
name: traceability
description: Build a build-level defect-to-case traceability matrix from release notes and the case index without binding a product line. Triggers on Chinese phrases like “缺陷追溯矩阵”, “检查修复缺陷有没有用例”, or “追溯版本缺陷用例”.
---

Each release-note defect: whether an indexed case carries its id. Do not submit a result.

0. Ids are the fix list. Read `{"pack":"source-read","product":"<product>","build":"<build>","inputs":{"build_page":{"external":"buildsite:file:<link>"}}}` (`<link>`: the entry's link, no scheme or host). Both `product` and `build`, or they miss this build's feed. If the projection is running, `get_nodes` that run, then start. If the original is absent, relay that. Do not reread.
1. `pack`=`traceability`. `inputs.defects`=`{"external":"knowledge:index:<product>:<build>?kind=defect&key=bug"}`. `inputs.cases`=`{"external":"knowledge:index:<product>:<build>?kind=case&key=defects"}`. Ids: the fix list plus defects already in the root. Same root. No `only=` or `fields=` on the ids. Do not ask the user for a defect id, and do not list `only=` yourself. The Hub adds `only=` and `fields=` (`case`, `defects`, `document`, `node`, `system`, `title`) and keeps a caller's. No `product`/`version`/`build`: the ids name them, so the run does not lock another build. `statuses` `["fixed"]` or `["known"]`; omit and both count.
2. `expected_sources` sorts ids, drops duplicates, groups by 50: `plm:bugs:<id>+…`. Only explicit `plm` is queried. Unknown or Bugzilla is not. Bugzilla is "status not read: the system is not connected" (a definite gap). Any other unread status is unknown with its cause. Never assume not closed.
3. Item id is system+id, or the id if the system was not given. The summary has the status and the number of test cases. Read `result.reference`. The end note lists what was omitted.
4. Join on (system, id). Same id, two systems: two items and a definite collision. No system on a case: join only if the id is in exactly one read system. Do not force a collision onto either system.
5. Relay each row in full: it starts "Defect X (release notes: ...; defect system: ...)". Supported: the first 5 (`<document>:<node>`, 30 title characters), then how many more. Not known (missing input) is not "no case"; the note has unread sources and truncation. Where the statuses contradict each other the defect system wins; traced cases stay.
6. `counts` in `cross_item`: defects, traced, untraced, closed and how many of those are traced (`tables/closed-statuses.json`, initial `closed`), status-unknown, contradictions, each view's total, truncation, unread sources. Truncation covers only the listed part.
7. `submit_result` does not change the matrix.

Unread source, missing entry, and a zero chosen status are the receipt. Do not guess the notes are absent. An absence refute waits on hub-view-scope / hub-read-absence. Do not treat this unknown as acceptance.

Feed: see `tables/knowledge-structure.json` (locked sprout, frozen sequence).
