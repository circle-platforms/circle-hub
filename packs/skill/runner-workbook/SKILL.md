---
name: runner-workbook
description: Embedded in a workflow and not loaded on its own. Read and write the automation runner's case workbook (the runner's template, a deterministic pack, G-column syntax and the read-back model). Do not judge content.
---

# Runner workbook

Read and write the automation runner's case workbook: fill rows from the runner's own template, pack them deterministically, use the G-column syntax and the read-back model. How a plan becomes rows is the workflow's concern. This pack does not read a plan. The Hub does not generate content. The client uses this code to build a workbook, and the Hub recomputes the check with the same code.
