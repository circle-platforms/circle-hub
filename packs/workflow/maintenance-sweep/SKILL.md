---
name: maintenance-sweep
description: Compare command definition changes between two builds to find automated test cases from the earlier build that need to be updated or retired without binding a product line. Triggers on Chinese phrases like “维护巡检”, “查哪些自动化用例受命令变更影响”, “对比两个构建找出要改的用例”, or “检查已删除命令对应的旧用例”.
---

The Hub computed the cases. Do not submit a result.

`knowledge:<view>:<product>:<build>[?parameters]`. Copy the registered case (ORBIT, Rel_ORBIT_7_1_0_30). Do not write orbit, and do not change the delimiter. Impact `<start>..<target>`.

(1) `@` used as the delimiter. Wrong: `knowledge:facets@ORBIT@Rel_ORBIT_7_1_0_30?kind=case&by=commands`.
(2) The build is missing. Wrong: `knowledge:facets:ORBIT?kind=case&by=commands`.
(3) A required parameter is missing. Wrong: `knowledge:index:ORBIT:Rel_ORBIT_7_1_0_30?key=commands`. Right: `knowledge:index:ORBIT:Rel_ORBIT_7_1_0_30?kind=case&key=commands`.

Copy: `knowledge:facets:ORBIT:Rel_ORBIT_7_1_0_29?kind=case&by=commands`
`knowledge:impact:ORBIT:Rel_ORBIT_7_1_0_29..Rel_ORBIT_7_1_0_30?changed=definition&attached=case&attached_fields=autoid,document,node,title&catalog=commands@1`

1. Bind both as `{"external":"<copied id>"}`; facets is the start root. (unknown_only=true) still starts (step 7). Any other truncation refuses the start: read notes, do not retry that root. `pack`=`maintenance-sweep`. Impact needs `catalog=commands@1`; manual text does not count. No `product`, `version` or `build`.
2. Each item is one case in the previous version (the start build), with its title and automation id (autoid). An autoid means it is an automated case compiled for that previous version. Only read documents. Read `result.reference` with `get_nodes`.
3. Relay each conclusion as it stands, removed and changed apart. Do not fill a gap. Then change the previous version's automated cases.
- `maintenance-sweep.case.command_removed` is blocking: the command was removed, so the old steps cannot run on the new version. Rewrite the automated case to a replacement from the new version's command tree, or retire it and tell the user.
- `maintenance-sweep.case.command_changed` is advisory: the command remains and its definition differs. First 3 differences and how many more (≤200; the rest once in the run detail). It was compiled against the old definition; a value or the spelling may be wrong. Rewrite it against those differences. Do not stop after reading them.
- Recompile those automated cases on the new version with case-compile, autoids in the scope. The command check uses that command tree. Changed only after that compile.
4. Text-only or an added path is not an item. None read: support. A skipped document: unknown (which documents, who fills them). None does not prove no stale case. An omitted definition is unknown.
5. `ignore_fields` skips those top-level names; the same name nested is still compared.
6. `submit_result` does not change the Hub's conclusion. A note submitted there is the model's own judgment.
7. The client must `get_nodes` the facets `src:`. Check `kind=case`, `by=[commands]`, root, `truncated`, `unknown_only`, `unknown_entries`, `skipped`, `notes`. Only `truncated=false` and `skipped=0` is complete. `unknown_only=true`: say “另有 M 个用例的命令归属未知（不是 0 个，也不算未归位），范围是否完整不知道”. M is `unknown_entries`. Other `truncated=true` is step 1. N = null-`commands` `count`, else 0 if `truncated=false`. `skipped=0`: “有 N 个用例没有解析出命令（未归位），没算进巡检范围”. `skipped>0`: “至少 N 个用例没有解析出命令（未归位），没算进巡检范围；另有 K 份来源未读，其中的用例不知道” (K=`skipped`). N=0 still must not mean no unplaced case. reproduce the root; it is reread automatically. `note.message` on both branches. N>0: at most one page from `build.root` (empty `commands`) with the next-page reference or cursor; not equal to N. Export outside the repository. Ask the user. No model call.

Feed is automatic (locked sprout, frozen sequence). Contradictory versions stay out. A knowledge-contribution adds only a verbatim quotation (`tables/knowledge-structure.json`).
