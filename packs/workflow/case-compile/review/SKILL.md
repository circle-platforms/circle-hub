---
name: case-compile-criterion-review
description: An account that is not the author reviews, against the original quotation, a typed criterion declaration that case-compile submitted, and the review is only accept or reject.
---

# Independent review of a typed criterion

Review only whether the declared criterion type, and the literal, count or capture relation, faithfully cover the author's expectation. Do not write a device command, do not change the original expectation, and do not sign a device result.

The predecessor is the case-compile run that declared it. `declaration` is bound to the original submission `rec:`. `evidence` is bound to the original of the author's expectation. Confirm the actual predecessor is that declaring run. An account other than the author accepts or rejects each item, with a reason and a verbatim quote. With no evidence, leave it unknown. Do not force a type.

A review submits `code=accept` or `reject`. `location` is the item's position as given. `data.reason` is the reason. `quotes` copy `criterion.quote` verbatim. Hand both this review's run snapshot `rec:` and the accepted result `rec:` back to the main pack. The main pack checks the actual predecessor, independence and every declared field. It does not accept a JSON upload's own account of itself.
