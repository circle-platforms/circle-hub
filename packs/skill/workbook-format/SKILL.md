---
name: workbook-format
description: Read and parse XLSX workbooks into original sheet structure, canonical cell selectors, and verbatim cell fragments without assigning business roles. Triggers on Chinese phrases like “解析 XLSX 工作簿结构”, “按单元格选择器读取表格”, or “提取 Excel 原文片段”.
---

# Workbook read

Gives the original structure of an XLSX workbook, canonical selectors and cell spans. It does not judge a work role. An administrator installs it. A work pack declares the dependency and the run locks the pack digest. A format that does not hold returns a structured parse failure. It does not guess and it does not classify the body.
