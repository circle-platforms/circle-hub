---
name: html-format
description: Read and parse generic HTML documents into block boxes, canonical block or link selectors, and verbatim source quotations without assigning business roles. Triggers on Chinese phrases like “解析 HTML 文档结构”, “按块选择器定位 HTML 片段”, or “提取 HTML 原文引文”.
---

# HTML read

Gives the block-box structure of a general HTML document, block selectors (`b/<k>`, `b/<a>-<b>`), link selectors (`a/<k>`) and a quotation of the original. It does not judge a work role. An administrator installs it. A work pack declares the dependency and the run locks the pack digest. A format that does not hold returns a structured parse failure. It does not guess and it does not classify the body.
