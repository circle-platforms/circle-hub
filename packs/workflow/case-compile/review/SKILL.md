---
name: case-compile-criterion-review
description: Independently review typed criterion declarations submitted by case-compile from a non-author account against verbatim source quotes, returning accept or reject decisions. Triggers on Chinese phrases like “独立复核类型化判据”, “复核检查点声明”, or “审核类型化判据”.
---

# Typed Criterion Independent Review

Review only whether each declared criterion's type, literal, count, range, and capture relationships faithfully cover the test case's expected result. Don't author device commands, edit original expected results, or sign off device execution outcomes.

Use the original `case-compile` declaration run as `predecessor`, bind `declaration` to the original submission `rec:`, and bind `evidence` to the original test-case expected-result source. Verify that the actual predecessor matches the original declaration run, then from a non-author account accept or reject each item with a reason and verbatim `quotes`. If evidence is missing, leave it unknown instead of forcing a criterion type.

Submit review findings with `code="accept"` or `code="reject"`, copying `location` verbatim from the item, explaining the decision in `data.reason`, and copying the original `criterion.quote` verbatim into `quotes`. Return both this review run's snapshot `rec:` and accepted result `rec:` to the main pack; the main pack verifies the actual predecessor, reviewer independence, and all declaration fields without trusting self-reported uploaded JSON.
