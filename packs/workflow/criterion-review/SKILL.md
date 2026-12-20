---
name: criterion-review
description: Review submitted criterion-change declarations and verbatim source quotations from a non-author account; requires explicitly binding the declaration and expected source references without binding a product line. Triggers on Chinese phrases like “复核判据变更声明”, “非作者复核判据”, “确认判据修改”, or “审批判据变更”.
---

# Review of a declared criterion change

This task is not bound to a product line: do not give `start_run` a `product`, `version` or `build`, and do not write them into `parameters`. This task reviews the declaration in the submission the judgment request points at. It is not the predecessor's accepted result. Bind `declaration`'s `rec:` and the expected original in `evidence` explicitly, as `next_action` says. `predecessor` is the declaration run. An `src` input binds the whole original (no parser and no selector). A `rec` input may bind a fragment. `quotes` still point at the exact fragment the declaration cited.

Read the old criterion, the new criterion, the assertion and the basis, one by one, and draft accept or not, the reason and the quotation. Whether it is accepted must be confirmed by the owner of the current account. The model only drafts. It cannot confirm for a person. The author's account is not independent, including a different session or a different model family.

Each item's `review` slot submits one statement: `code` is `accept` or `reject`, `text` is what is confirmed, `location` is this declaration's position, `data.reason` is the reason, and `quotes` attach the verbatim original of the expected source the declaration cited.

When the original or the permission is missing, bind `evidence`, ask an administrator to grant it, or have a non-author who is allowed to review it. Do not treat missing input as a reason to reject the new criterion. The Hub does not judge whether the content of the new criterion is correct, and it does not modify the source file.

Feed layer: every case, defect, build and specification this pack reads through the Hub is entered by the program, with the locked sprout and the frozen sequence. A view is read as the feed layer before that locked sprout and frozen sequence. An object whose version is undeclared, and an object whose versions contradict each other, are counted on their own and do not enter the version difference. Circle adds, only through knowledge-contribution and only with a verbatim quotation, the semantics the program cannot fill. The run does not ask a person. The structure contract is that pack's `tables/knowledge-structure.json`, or the root path from `get_nodes`.
