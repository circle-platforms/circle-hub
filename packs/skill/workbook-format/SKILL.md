---
name: workbook-format
description: Read an XLSX workbook and parse its original structure, canonical selectors and cell spans, extracting only that structure; do not judge a work role.
---

# Workbook read

Gives the original structure of an XLSX workbook, canonical selectors and cell spans. It does not judge a work role. An administrator installs it. A work pack declares the dependency and the run locks the pack digest. A format that does not hold returns a structured parse failure. It does not guess and it does not classify the body.
