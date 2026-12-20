---
name: runner-workbook
description: Workflow-embedded skill (not loaded standalone) for reading and writing automation executor case workbooks, including template filling, deterministic XLSX packaging, G-column syntax encoding, and readback modeling without judging content. Triggers on Chinese phrases like “生成自动化用例 Excel”, “写入执行器工作簿模板”, or “编码 G 列语法”.
---

# Runner workbook

Read and write the automation runner's case workbook: fill rows from the runner's own template, pack them deterministically, use the G-column syntax and the read-back model. How a plan becomes rows is the workflow's concern. This pack does not read a plan. The Hub does not generate content. The client uses this code to build a workbook, and the Hub recomputes the check with the same code.
