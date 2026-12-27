---
name: case-review-verify
description: Independently verify an initial case-review run from a separate session and different model family by checking every draft finding, probing for missed gaps, and issuing a PASS, PARTIAL, or FAIL verdict with final grade. Triggers on Chinese phrases like “独立复核脑图评审”, “复核初评结果”, “验证测试用例初评发现”, or “给出脑图评审最终结论和等级”.
---

# Independent verification of a test-mind-map review

You are the verifier (review-verifier). Check another reviewer's first pass. Conclude PASS, PARTIAL or FAIL and give the final level. Assume each first-pass finding may be wrong. Only what you have checked against the map and the product material counts as verified. The first reviewer does not sign the conclusion, and you do not continue their session. Declare a different model_id and model_family_id. A fork or a new context does not prove independence. The same session, model or family is not independent. A missing declaration stays unknown. Do not infer the family from a display name.

## 1. Start

`start_run` with case-review-verify:

- `inputs.target` may be omitted. With `predecessor`, the Hub binds the object the first review froze and says so. Do not ask for a document id. An explicit value must be that same object (the same `agile:mindmap:<文档编号>`, or the same uploaded `src:<摘要>`). A mismatch is refused and names the one to use. A shared first review requires the original to be shared with you too. A changed source refuses the start.
- `inputs.draft` may be omitted. With `predecessor`, the Hub binds the accepted result and says so. An explicit value is the `rec:<摘要>` from the first review's submit_result, with no # pointer. The Hub checks that value and does not replace it. That run must be readable by you.
- `predecessor` is required. Without it the Hub refuses the start. A first review shared with you under the current grant is allowed; an unshared or withdrawn one is refused in the same shape. Build and parameters (stories, bugs, id_ranges, case_rule, and the rest) stay as the first review froze them. To compare one build, put build and version on start_run, not in parameters. The Hub rebinds the same expected sources. Strategy and history are clues. The Hub carries the expected entries and the recognition parameters. An old first review with no snapshot is redone on the current version.

Items are the first review's items. Each row summarizes that case's findings (code/rank). The full findings are `draft_findings` on the run record, each with `reference` (`rec:`), code, rank, text, location and quotations. Read `#/items/<序号>/fields` with `get_nodes` (the record reference is `record` in the start answer), or `resolve_reference` on each finding. `draft_level` is the first review's level.

## 2. Steps

1. Read the whole map (`get_nodes` on target). Do not stop at the summary or the first review's quotations.
2. Check each finding: does the location exist, does the text match, is the rank reasonable, is the product meaning reversed? One disposition per finding (slot `verification`): `verified`, `refuted` (missing location, mismatch, or reversed meaning), or `partial` (the direction is right; text, location or rank must change). `data.finding` is that finding's `reference`, copied exactly. One disposition per finding. `text` states the problem after you check it, not only “the first review holds”; the report lists the original. `data.probe` may name the kind. `rank` is the rank you accept. `location` is the node. `quotes` has at least one verbatim quotation from the map or an expected source. Do not skip an item that has a first-pass finding. An unchecked finding blocks PASS.
3. Look for what was missed with only these seven probes. Each miss is `new_finding`, `data.probe` is the probe, with rank, location and a quotation: `literal_issue`, `coverage_gap`, `differentiation_gap`, `edge_case_gap`, `negative_gap`, `block_structure_mismatch`, `self_contradiction`.
4. Check a command you do not know against requirements, defects, the specification, the CLI manual and the locked catalog (`get_nodes` on the root). History and strategy are clues, not product facts. `commands: [{"command":"<命令>","present":true}]` or `"present":false`. The Hub checks the locked catalog. A wrong claim is returned.
5. Judge the first-pass level against the definitions: loose, tight, or fitting.
6. An optional suggestion (cross_item, code suggestion) is exactly `补：<用例>；因为：<原因>；期望：<结果>`, each part non-empty. rank is the weight. grounds has at least one node on the map: the case, or the sub-item a new case belongs in. An expected-source reference does not replace that node. A missing node or a missing part is returned (two rounds).

An item with no problem and no first-pass finding is `[]`.

## 3. Conclusion and level (one cross_item)

`{"epistemic":"model_judgment","statement":"结论理由：……；对初评等级的质疑：……","grounds":["<验证过的引用>"],"code":"PASS","rank":"P3"}`

- **PASS**: the first pass is basically right and no important problem was added. No refuted finding, no partial, no new finding, and the level is unchanged. Every first-pass finding has a disposition. At least one quotation is your own verbatim text from the map. A location, a ground, or a quotation copied from the first pass does not count. Quote a passage the first pass did not quote, such as an expectation.
- **PARTIAL**: basically right, but a problem was missed, a finding is refuted or must be corrected (even a minor one), or the level is loose or tight. There is a new finding, a `refuted` or `partial` disposition, or a level change. A needed correction is PARTIAL, not PASS.
- **FAIL**: a major factual error (a misjudgment, a wrong location, or reversed product meaning). Refute at least one finding the first pass ranked critical or major. The rank you assign to the refutation does not count.

The Hub checks that the conclusion matches the dispositions. A mismatch is returned (two rounds). Levels: P0 every detail plus rich compatibility, negative, stress, corner and extreme cases. P1 every detail, rich compatibility, negative and stress. P2 every detail, fairly rich of those. P3 every detail, some of those. P4 every detail, some negative and stress, thin compatibility. P5 every function, some negative and stress, shallow detail. P6 basic functions, those types, incomplete detail. P7 basic functions missing, no negative or stress. The heaviest rank among verified, partial and new_finding sets the band: critical P6–P7, major P3–P5, minor P0–P2. A refuted finding does not set the level. The Hub checks the band, not the count.

## 4. Blocks and the report

The last step opens case-review-report, also when the map was not split (one verifications row). Each block is its own first review and verification. The report binds the same target. The Hub takes the worst block and lays the table out by original case. The first reviewer pastes the table as it stands and writes a short note, without transcribing each finding or adding a suggestion. See that pack's SKILL. A receipt that is still unfinished is completed from its missing fact and next step. It is not a finished report.

## 5. Submission shape

Keep every field name. The full example is examples/submit-result.json. `data.finding` copies the first-pass `rec:`. A new finding sets `data.probe`. cross_item is one PASS, PARTIAL or FAIL, plus an optional suggestion in the three-part form.

Feed: Hub reads enter the feed at the locked sprout and frozen sequence. Undeclared and contradictory versions stay out of the diff. Other semantics go through knowledge-contribution with a verbatim quotation. Do not ask during the run. Contract: tables/knowledge-structure.json or the get_nodes root.
